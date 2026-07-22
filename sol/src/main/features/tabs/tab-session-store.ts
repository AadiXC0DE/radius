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
import {
  compareTabSessionSnapshots,
  resolveTabSessionReadMode,
  selectTabSessionRead,
  summarizeTabSessionSnapshot,
  type TabSessionReadMode,
  type TabSessionSnapshotComparison,
  type TabSessionSnapshotSummary,
} from '@main/features/tabs/tab-session-equivalence'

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
const MAX_ROUTE8_DIAGNOSTICS = 200
const windowSessionIds = new Map<number, string>()
let route8DiagnosticSequence = 0

export type TabSessionRoute8Diagnostic = {
  schemaVersion: 1
  scenarioId: string
  at: string
  status: 'failed' | 'migration'
  phase: 'shadow-comparison' | 'read-cutover' | 'write-mirror' | 'migration'
  trigger: string
  selectedRecoveryPath: 'legacy-file' | 'electron-native' | 'none'
  readMode: TabSessionReadMode
  profileId: string | null
  sessionWindowId: string | null
  nativeRevision: number | null
  legacyRevision: number | null
  nativeSummary: TabSessionSnapshotSummary | null
  legacySummary: TabSessionSnapshotSummary | null
  divergences: TabSessionSnapshotComparison['divergences']
  error?: string
}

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

function removeLegacySnapshotFiles(profileId: string | null): void {
  for (const filePath of sessionPathsFor(profileId)) {
    if (!existsSync(filePath)) continue
    try {
      unlinkSync(filePath)
    } catch (error) {
      console.warn('[browser-shell] failed to retire legacy tab session snapshot', {
        filePath,
        error,
      })
    }
  }
}

function route8DiagnosticsPathFor(profileId: string | null): string {
  return `${sessionPathsFor(profileId)[0]}.route8-diagnostics.json`
}

export function readTabSessionRoute8Diagnostics(
  profileId: string | null,
): TabSessionRoute8Diagnostic[] {
  const filePath = route8DiagnosticsPathFor(profileId)
  if (!existsSync(filePath)) return []
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as unknown
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is TabSessionRoute8Diagnostic => Boolean(
        entry && typeof entry === 'object' && (entry as TabSessionRoute8Diagnostic).schemaVersion === 1,
      ))
      : []
  } catch (error) {
    console.warn('[browser-shell] failed to read route-8 tab session diagnostics', error)
    return []
  }
}

export function clearTabSessionRoute8Diagnostics(profileId: string | null): void {
  const filePath = route8DiagnosticsPathFor(profileId)
  if (!existsSync(filePath)) return
  try {
    unlinkSync(filePath)
  } catch (error) {
    console.warn('[browser-shell] failed to clear route-8 tab session diagnostics', error)
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function recordTabSessionRoute8Diagnostic(
  profileId: string | null,
  diagnostic: Omit<
    TabSessionRoute8Diagnostic,
    'schemaVersion' | 'scenarioId' | 'at' | 'profileId'
  >,
): void {
  route8DiagnosticSequence += 1
  const entry: TabSessionRoute8Diagnostic = {
    schemaVersion: 1,
    scenarioId: `${Date.now().toString(36)}-${process.pid}-${route8DiagnosticSequence}`,
    at: new Date().toISOString(),
    profileId,
    ...diagnostic,
  }
  try {
    const previous = readTabSessionRoute8Diagnostics(profileId)
    const last = previous.at(-1)
    if (
      last &&
      last.status === entry.status &&
      last.phase === entry.phase &&
      last.trigger === entry.trigger &&
      last.selectedRecoveryPath === entry.selectedRecoveryPath &&
      last.sessionWindowId === entry.sessionWindowId &&
      last.nativeRevision === entry.nativeRevision &&
      last.legacyRevision === entry.legacyRevision
    ) {
      return
    }
    writeJsonAtomic(
      route8DiagnosticsPathFor(profileId),
      [...previous, entry].slice(-MAX_ROUTE8_DIAGNOSTICS),
      { space: 2 },
    )
  } catch (error) {
    console.error('[browser-shell] failed to persist route-8 tab session diagnostic', {
      diagnostic: entry,
      error,
    })
  }
  console.error('[browser-shell:tab-session-route8]', JSON.stringify(entry))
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

type NativeProfileSnapshotRead = {
  apiAvailable: boolean
  snapshot: BrowserShellProfileTabSessionSnapshot | null
  error: unknown | null
}

type NativeProfileSnapshotWriteVerification = {
  snapshot: BrowserShellProfileTabSessionSnapshot | null
  comparison: TabSessionSnapshotComparison | null
  trigger: 'native-write-readback-api-unavailable' | 'native-write-readback-missing' | 'native-write-readback-diverged' | null
}

function verifyNativeProfileSnapshotWrite(
  browserSession: BrowserProfileSession | null,
  expected: BrowserShellProfileTabSessionSnapshot,
): NativeProfileSnapshotWriteVerification {
  if (typeof browserSession?.getBrowserTabSession !== 'function') {
    return {
      snapshot: null,
      comparison: null,
      trigger: 'native-write-readback-api-unavailable',
    }
  }
  const snapshot = normalizeProfileSnapshot(browserSession.getBrowserTabSession())
  if (!snapshot) {
    return {
      snapshot: null,
      comparison: null,
      trigger: 'native-write-readback-missing',
    }
  }
  const comparison = compareTabSessionSnapshots(snapshot, expected)
  return {
    snapshot,
    comparison,
    trigger: comparison.equivalent ? null : 'native-write-readback-diverged',
  }
}

function readNativeProfileSnapshot(profileId: string | null): NativeProfileSnapshotRead {
  const browserSession = profileSessionFor(profileId)
  if (typeof browserSession?.getBrowserTabSession !== 'function') {
    return { apiAvailable: false, snapshot: null, error: null }
  }
  try {
    return {
      apiAvailable: true,
      snapshot: normalizeProfileSnapshot(browserSession.getBrowserTabSession()),
      error: null,
    }
  } catch (error) {
    console.warn('[browser-shell] failed to load native browser tab session snapshot', error)
    return { apiAvailable: true, snapshot: null, error }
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
  const readMode = resolveTabSessionReadMode()
  const keepLegacyWriter = readMode !== 'bridge'
  const browserSession = profileSessionFor(profileId)
  const canWriteNative = canWriteProfileSnapshotToNative(normalized)
  if (keepLegacyWriter || canWriteNative) {
    writeProfileSnapshotFile(sessionPathsFor(profileId)[0], normalized)
  }
  if (
    canWriteNative &&
    typeof browserSession?.setBrowserTabSession === 'function'
  ) {
    try {
      browserSession.setBrowserTabSession(
        browserShellProfileTabSessionSnapshotForNativeRestore(normalized),
      )
      if (!keepLegacyWriter) {
        const verification = verifyNativeProfileSnapshotWrite(browserSession, normalized)
        if (!verification.trigger) {
          removeLegacySnapshotFiles(profileId)
        } else {
          const legacySummary = summarizeTabSessionSnapshot(normalized)
          recordTabSessionRoute8Diagnostic(profileId, {
            status: 'failed',
            phase: 'write-mirror',
            trigger: `native-profile-${verification.trigger}`,
            selectedRecoveryPath: 'legacy-file',
            readMode,
            sessionWindowId: normalized.lastActiveWindowId,
            nativeRevision: verification.comparison?.nativeSummary.revision ?? (
              verification.snapshot ? summarizeTabSessionSnapshot(verification.snapshot).revision : null
            ),
            legacyRevision: legacySummary.revision,
            nativeSummary: verification.comparison?.nativeSummary ?? (
              verification.snapshot ? summarizeTabSessionSnapshot(verification.snapshot) : null
            ),
            legacySummary,
            divergences: verification.comparison?.divergences ?? [],
          })
        }
      }
    } catch (error) {
      console.warn('[browser-shell] failed to save native browser tab session snapshot', error)
      const legacySummary = summarizeTabSessionSnapshot(normalized)
      recordTabSessionRoute8Diagnostic(profileId, {
        status: 'failed',
        phase: 'write-mirror',
        trigger: 'native-profile-write-failed',
        selectedRecoveryPath: 'legacy-file',
        readMode,
        sessionWindowId: normalized.lastActiveWindowId,
        nativeRevision: null,
        legacyRevision: legacySummary.revision,
        nativeSummary: null,
        legacySummary,
        divergences: [],
        error: errorMessage(error),
      })
    }
  } else if (canWriteNative) {
    if (!keepLegacyWriter) {
      writeProfileSnapshotFile(sessionPathsFor(profileId)[0], normalized)
    }
    const legacySummary = summarizeTabSessionSnapshot(normalized)
    recordTabSessionRoute8Diagnostic(profileId, {
      status: 'failed',
      phase: 'write-mirror',
      trigger: 'native-profile-write-api-unavailable',
      selectedRecoveryPath: 'legacy-file',
      readMode,
      sessionWindowId: normalized.lastActiveWindowId,
      nativeRevision: null,
      legacyRevision: legacySummary.revision,
      nativeSummary: null,
      legacySummary,
      divergences: [],
    })
  }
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
  const readMode = resolveTabSessionReadMode()
  const keepLegacyWriter = readMode !== 'bridge'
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
  if (keepLegacyWriter || canWriteNative) {
    writeProfileSnapshotFile(sessionPathsFor(profileId)[0], profileSnapshotForFile)
  }
  if (
    canWriteNative &&
    typeof browserSession?.setBrowserTabSessionWindow === 'function'
  ) {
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
      if (!keepLegacyWriter) {
        const verification = verifyNativeProfileSnapshotWrite(browserSession, profileSnapshotForFile)
        if (!verification.trigger) {
          removeLegacySnapshotFiles(profileId)
        } else {
          const legacySummary = summarizeTabSessionSnapshot(profileSnapshotForFile)
          recordTabSessionRoute8Diagnostic(profileId, {
            status: 'failed',
            phase: 'write-mirror',
            trigger: `native-window-${verification.trigger}`,
            selectedRecoveryPath: 'legacy-file',
            readMode,
            sessionWindowId: windowSessionId,
            nativeRevision: verification.comparison?.nativeSummary.revision ?? (
              verification.snapshot ? summarizeTabSessionSnapshot(verification.snapshot).revision : null
            ),
            legacyRevision: legacySummary.revision,
            nativeSummary: verification.comparison?.nativeSummary ?? (
              verification.snapshot ? summarizeTabSessionSnapshot(verification.snapshot) : null
            ),
            legacySummary,
            divergences: verification.comparison?.divergences ?? [],
          })
        }
      }
    } catch (error) {
      console.warn('[browser-shell] failed to save native browser tab session window', error)
      const legacySummary = summarizeTabSessionSnapshot(profileSnapshotForFile)
      recordTabSessionRoute8Diagnostic(profileId, {
        status: 'failed',
        phase: 'write-mirror',
        trigger: 'native-window-write-failed',
        selectedRecoveryPath: 'legacy-file',
        readMode,
        sessionWindowId: windowSessionId,
        nativeRevision: null,
        legacyRevision: legacySummary.revision,
        nativeSummary: null,
        legacySummary,
        divergences: [],
        error: errorMessage(error),
      })
    }
    return true
  }
  if (canWriteNative) {
    if (!keepLegacyWriter) {
      writeProfileSnapshotFile(sessionPathsFor(profileId)[0], profileSnapshotForFile)
    }
    const legacySummary = summarizeTabSessionSnapshot(profileSnapshotForFile)
    recordTabSessionRoute8Diagnostic(profileId, {
      status: 'failed',
      phase: 'write-mirror',
      trigger: 'native-window-write-api-unavailable',
      selectedRecoveryPath: 'legacy-file',
      readMode,
      sessionWindowId: windowSessionId,
      nativeRevision: null,
      legacyRevision: legacySummary.revision,
      nativeSummary: null,
      legacySummary,
      divergences: [],
    })
  }
  return true
}

function readProfileSnapshot(profileId: string | null): BrowserShellProfileTabSessionSnapshot | null {
  const readMode = resolveTabSessionReadMode()
  const nativeRead = readNativeProfileSnapshot(profileId)
  const fileRead = readProfileSnapshotFile(profileId)
  const legacySnapshot = fileRead?.snapshot ?? null

  if (readMode === 'bridge') {
    const recordBridgeFailure = (
      trigger: string,
      nativeSnapshot: BrowserShellProfileTabSessionSnapshot | null,
      error?: unknown,
    ) => {
      const comparison = nativeSnapshot && legacySnapshot
        ? compareTabSessionSnapshots(nativeSnapshot, legacySnapshot)
        : null
      recordTabSessionRoute8Diagnostic(profileId, {
        status: 'failed',
        phase: 'read-cutover',
        trigger,
        selectedRecoveryPath: legacySnapshot ? 'legacy-file' : 'none',
        readMode,
        sessionWindowId: legacySnapshot?.lastActiveWindowId ?? nativeSnapshot?.lastActiveWindowId ?? null,
        nativeRevision: comparison?.nativeSummary.revision ?? (
          nativeSnapshot ? summarizeTabSessionSnapshot(nativeSnapshot).revision : null
        ),
        legacyRevision: comparison?.legacySummary.revision ?? (
          legacySnapshot ? summarizeTabSessionSnapshot(legacySnapshot).revision : null
        ),
        nativeSummary: comparison?.nativeSummary ?? (
          nativeSnapshot ? summarizeTabSessionSnapshot(nativeSnapshot) : null
        ),
        legacySummary: comparison?.legacySummary ?? (
          legacySnapshot ? summarizeTabSessionSnapshot(legacySnapshot) : null
        ),
        divergences: comparison?.divergences ?? [],
        ...(error ? { error: errorMessage(error) } : {}),
      })
    }

    if (!nativeRead.apiAvailable) {
      if (legacySnapshot) recordBridgeFailure('native-api-unavailable', null)
      return legacySnapshot
    }
    if (nativeRead.error) {
      if (legacySnapshot) recordBridgeFailure('native-read-failed', null, nativeRead.error)
      return legacySnapshot
    }
    if (!legacySnapshot) return nativeRead.snapshot

    if (nativeRead.snapshot) {
      const comparison = compareTabSessionSnapshots(nativeRead.snapshot, legacySnapshot)
      if (comparison.equivalent) {
        removeLegacySnapshotFiles(profileId)
        return nativeRead.snapshot
      }
    }

    const browserSession = profileSessionFor(profileId)
    try {
      if (typeof browserSession?.setBrowserTabSession !== 'function') {
        recordBridgeFailure('native-migration-write-api-unavailable', nativeRead.snapshot)
        return legacySnapshot
      }
      browserSession.setBrowserTabSession(
        browserShellProfileTabSessionSnapshotForNativeRestore(legacySnapshot),
      )
      const migratedSnapshot = normalizeProfileSnapshot(browserSession.getBrowserTabSession?.())
      if (!migratedSnapshot) {
        recordBridgeFailure('native-migration-readback-missing', nativeRead.snapshot)
        return legacySnapshot
      }
      const comparison = compareTabSessionSnapshots(migratedSnapshot, legacySnapshot)
      if (!comparison.equivalent) {
        recordBridgeFailure('native-migration-readback-diverged', migratedSnapshot)
        return legacySnapshot
      }
      removeLegacySnapshotFiles(profileId)
      const summary = summarizeTabSessionSnapshot(migratedSnapshot)
      recordTabSessionRoute8Diagnostic(profileId, {
        status: 'migration',
        phase: 'migration',
        trigger: nativeRead.snapshot ? 'legacy-equivalence-migration' : 'native-snapshot-bootstrap',
        selectedRecoveryPath: 'electron-native',
        readMode,
        sessionWindowId: migratedSnapshot.lastActiveWindowId,
        nativeRevision: summary.revision,
        legacyRevision: summary.revision,
        nativeSummary: summary,
        legacySummary: summary,
        divergences: [],
      })
      return migratedSnapshot
    } catch (error) {
      console.warn('[browser-shell] failed to migrate legacy tab session snapshot', error)
      recordBridgeFailure('native-migration-write-failed', nativeRead.snapshot, error)
      return legacySnapshot
    }
  }

  const nativeSnapshot = nativeRead.snapshot
    ? mergePreservedEmptyGroupsIntoProfileSnapshot(nativeRead.snapshot, legacySnapshot)
    : null
  const selection = selectTabSessionRead({
    mode: readMode,
    nativeSnapshot,
    legacySnapshot,
  })

  const recordSelectionFailure = (trigger: string, error?: unknown) => {
    recordTabSessionRoute8Diagnostic(profileId, {
      status: 'failed',
      phase: readMode === 'shadow' ? 'shadow-comparison' : 'read-cutover',
      trigger,
      selectedRecoveryPath: selection.source === 'legacy'
        ? 'legacy-file'
        : selection.source === 'native'
          ? 'electron-native'
          : 'none',
      readMode,
      sessionWindowId: selection.snapshot?.lastActiveWindowId ?? null,
      nativeRevision: selection.comparison?.nativeSummary.revision ?? (
        nativeSnapshot ? summarizeTabSessionSnapshot(nativeSnapshot).revision : null
      ),
      legacyRevision: selection.comparison?.legacySummary.revision ?? (
        legacySnapshot ? summarizeTabSessionSnapshot(legacySnapshot).revision : null
      ),
      nativeSummary: selection.comparison?.nativeSummary ?? (
        nativeSnapshot ? summarizeTabSessionSnapshot(nativeSnapshot) : null
      ),
      legacySummary: selection.comparison?.legacySummary ?? (
        legacySnapshot ? summarizeTabSessionSnapshot(legacySnapshot) : null
      ),
      divergences: selection.comparison?.divergences ?? [],
      ...(error ? { error: errorMessage(error) } : {}),
    })
  }

  if (nativeRead.error && legacySnapshot) {
    recordSelectionFailure('native-read-failed', nativeRead.error)
  } else if (!nativeRead.apiAvailable && legacySnapshot && readMode !== 'legacy') {
    recordSelectionFailure('native-api-unavailable')
  } else if (selection.trigger === 'shadow-divergence' || selection.fallback) {
    recordSelectionFailure(selection.trigger ?? 'automatic-fallback')
  }

  if (legacySnapshot && !nativeSnapshot && nativeRead.apiAvailable) {
    const browserSession = profileSessionFor(profileId)
    try {
      if (typeof browserSession?.setBrowserTabSession === 'function') {
        browserSession.setBrowserTabSession(
          browserShellProfileTabSessionSnapshotForNativeRestore(legacySnapshot),
        )
        writeProfileSnapshotFile(sessionPathsFor(profileId)[0], legacySnapshot)
        const legacySummary = summarizeTabSessionSnapshot(legacySnapshot)
        recordTabSessionRoute8Diagnostic(profileId, {
          status: 'migration',
          phase: 'migration',
          trigger: fileRead && fileRead.index > 0
            ? 'legacy-path-migration'
            : 'native-snapshot-bootstrap',
          selectedRecoveryPath: 'legacy-file',
          readMode,
          sessionWindowId: legacySnapshot.lastActiveWindowId,
          nativeRevision: legacySummary.revision,
          legacyRevision: legacySummary.revision,
          nativeSummary: legacySummary,
          legacySummary,
          divergences: [],
        })
      }
    } catch (error) {
      console.warn('[browser-shell] failed to migrate tab session snapshot', error)
      recordSelectionFailure('native-migration-write-failed', error)
    }
  } else if (nativeSnapshot && !legacySnapshot) {
    writeProfileSnapshotFile(sessionPathsFor(profileId)[0], nativeSnapshot)
    const nativeSummary = summarizeTabSessionSnapshot(nativeSnapshot)
    recordTabSessionRoute8Diagnostic(profileId, {
      status: 'migration',
      phase: 'migration',
      trigger: 'legacy-snapshot-bootstrap',
      selectedRecoveryPath: 'electron-native',
      readMode,
      sessionWindowId: nativeSnapshot.lastActiveWindowId,
      nativeRevision: nativeSummary.revision,
      legacyRevision: nativeSummary.revision,
      nativeSummary,
      legacySummary: nativeSummary,
      divergences: [],
    })
  }

  return selection.snapshot
}

export function readTabSessionSnapshot(
  profileId: string | null,
  windowSessionId?: string | null,
): BrowserShellTabSessionSnapshot | null {
  const profileSnapshot = readProfileSnapshot(profileId)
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
