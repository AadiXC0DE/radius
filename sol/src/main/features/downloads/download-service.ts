import fs from 'node:fs'
import path from 'node:path'

import {
  app,
  BrowserWindow,
  shell,
  type DownloadItem,
  type Session,
} from 'electron'

import {
  DOWNLOADS_REMOVED_EVENT,
  DOWNLOADS_UPDATED_EVENT,
  type DownloadTestActionLogEntry,
} from '@shared/downloads/contracts'
import type {
  DownloadRecord,
  DownloadSnapshot,
  DownloadSnapshotState,
  DownloadStatus,
} from '@shared/downloads/types'

type SnapshotSession = Session & {
  getDownloadSnapshots?: () => Promise<DownloadSnapshot[]>
  pauseDownload?: (id: string) => boolean
  resumeDownload?: (id: string) => boolean
  cancelDownload?: (id: string) => boolean
  openDownload?: (id: string) => boolean
  showDownloadInFolder?: (id: string) => boolean
  removeDownload?: (id: string) => boolean
  clearDownloadHistory?: () => number
  on(
    event: 'download-snapshot-updated',
    listener: (event: unknown, snapshot: DownloadSnapshot) => void,
  ): SnapshotSession
  on(
    event: 'download-snapshot-removed',
    listener: (event: unknown, payload: { id?: string }) => void,
  ): SnapshotSession
}

type DownloadSessionContext = {
  importedDownloadHistoryAtMs?: number
}

export type DownloadUpdateListener = (record: DownloadRecord | null, scopeId: string | null) => void
export type DownloadWindowScopeResolver = (window: BrowserWindow) => string | null

function toFilesystemSafeFilename(value: string): string {
  const trimmed = value.trim().replace(/[\\/:*?"<>|]/g, '-')
  return trimmed || 'download'
}

function deriveFilename(item: DownloadItem): string {
  const filename = item.getFilename()
  if (filename) {
    return toFilesystemSafeFilename(filename)
  }

  try {
    const url = new URL(item.getURL())
    const candidate = path.basename(decodeURIComponent(url.pathname))
    if (candidate) {
      return toFilesystemSafeFilename(candidate)
    }
  } catch {
    // Fall through to the generic name below.
  }

  return 'download'
}

function deriveDisplayFilename(item: DownloadItem, fallback: string): string {
  const savePath = item.getSavePath()
  if (savePath) {
    return toFilesystemSafeFilename(path.basename(savePath))
  }
  return deriveFilename(item) || fallback
}

function resolveDownloadsDirectory(): string {
  const override = process.env.BSHELL_DOWNLOADS_DIR?.trim()
  if (override) return override

  try {
    const homeDownloads = path.join(app.getPath('home'), 'Downloads')
    fs.mkdirSync(homeDownloads, { recursive: true })
    return homeDownloads
  } catch {
    return app.getPath('downloads')
  }
}

function resolveUniqueDownloadPath(item: DownloadItem): string {
  const downloadsDirectory = resolveDownloadsDirectory()
  const filename = deriveFilename(item)
  const extension = path.extname(filename)
  const baseName = path.basename(filename, extension)

  let attempt = 0
  while (true) {
    const candidateName = attempt === 0 ? filename : `${baseName} (${attempt})${extension}`
    const candidatePath = path.join(downloadsDirectory, candidateName)
    if (!fs.existsSync(candidatePath)) {
      return candidatePath
    }
    attempt += 1
  }
}

function statusFromSnapshotState(state: DownloadSnapshotState): DownloadStatus {
  if (state === 'active') return 'progressing'
  return state
}

function snapshotStateFromStatus(status: DownloadStatus): DownloadSnapshotState {
  if (status === 'progressing') return 'active'
  return status
}

function getCurrentBytesPerSecond(item: DownloadItem): number {
  return typeof item.getCurrentBytesPerSecond === 'function'
    ? item.getCurrentBytesPerSecond()
    : 0
}

function statusFromUpdatedState(item: DownloadItem, state: string): DownloadStatus {
  if (state === 'interrupted') return 'interrupted'
  return item.isPaused() ? 'paused' : 'progressing'
}

function statusFromDoneState(state: string): DownloadStatus {
  if (state === 'completed') return 'completed'
  if (state === 'cancelled') return 'cancelled'
  if (state === 'interrupted') return 'interrupted'
  return 'failed'
}

function isSnapshotState(value: unknown): value is DownloadSnapshotState {
  return value === 'active' ||
    value === 'paused' ||
    value === 'completed' ||
    value === 'cancelled' ||
    value === 'interrupted' ||
    value === 'failed'
}

function isTerminalDownload(record: DownloadRecord): boolean {
  return record.state !== 'active' && record.state !== 'paused'
}

function normalizeEpochMs(value: unknown, fallback?: number): number | undefined {
  const numeric = Number(value)
  if (!Number.isFinite(numeric) || numeric <= 0) return fallback
  return Math.floor(numeric < 10_000_000_000 ? numeric * 1000 : numeric)
}

function normalizeProgress(snapshot: DownloadSnapshot): DownloadRecord['progress'] {
  const rawProgress = snapshot.progress ?? {
    receivedBytes: (snapshot as DownloadRecord).receivedBytes,
    totalBytes: (snapshot as DownloadRecord).totalBytes,
    bytesPerSecond: (snapshot as DownloadRecord).bytesPerSecond,
    fraction: null,
  }
  const receivedBytes = Math.max(0, Number(rawProgress.receivedBytes) || 0)
  const rawTotalBytes = Number(rawProgress.totalBytes)
  const totalBytes = Number.isFinite(rawTotalBytes) && rawTotalBytes > 0
    ? rawTotalBytes
    : null
  const bytesPerSecond = snapshot.state === 'active'
    ? Math.max(0, Number(rawProgress.bytesPerSecond) || 0)
    : 0
  const rawFraction = typeof rawProgress.fraction === 'number'
    ? rawProgress.fraction
    : Number.NaN
  const fraction = totalBytes === null
    ? null
    : Number.isFinite(rawFraction)
      ? Math.max(0, Math.min(1, rawFraction))
      : Math.max(0, Math.min(1, receivedBytes / totalBytes))

  return { receivedBytes, totalBytes, bytesPerSecond, fraction }
}

function normalizeCapabilities(
  snapshot: DownloadSnapshot,
  state: DownloadSnapshotState,
): DownloadRecord['capabilities'] {
  const capabilities = snapshot.capabilities
  if (capabilities) {
    return {
      canPause: Boolean(capabilities.canPause),
      canResume: Boolean(capabilities.canResume),
      canCancel: Boolean(capabilities.canCancel),
      canOpen: Boolean(capabilities.canOpen),
      canShowInFolder: Boolean(capabilities.canShowInFolder),
    }
  }

  return defaultCapabilitiesForState(state, snapshot.savePath)
}

function defaultCapabilitiesForState(
  state: DownloadSnapshotState,
  savePath?: string,
): DownloadRecord['capabilities'] {
  const completedWithPath = state === 'completed' && Boolean(savePath)
  return {
    canPause: state === 'active',
    canResume: state === 'paused',
    canCancel: state === 'active' || state === 'paused',
    canOpen: completedWithPath,
    canShowInFolder: completedWithPath,
  }
}

function normalizeSnapshot(
  snapshot: DownloadSnapshot,
  context: DownloadSessionContext = {},
): DownloadRecord | null {
  const id = String(snapshot.id ?? '')
  if (!id) return null

  const state = isSnapshotState(snapshot.state) ? snapshot.state : 'failed'
  const progress = normalizeProgress({ ...snapshot, state })
  const filename = toFilesystemSafeFilename(
    snapshot.filename ||
      (snapshot.savePath ? path.basename(snapshot.savePath) : '') ||
      'download',
  )
  const startedAt = normalizeEpochMs(snapshot.startedAt, Date.now()) ?? Date.now()
  const completedAt = normalizeEpochMs(snapshot.completedAt)
  const importedAt = state !== 'active' && state !== 'paused'
    ? normalizeEpochMs(context.importedDownloadHistoryAtMs)
    : undefined

  return {
    id,
    url: String(snapshot.url ?? ''),
    filename,
    savePath: String(snapshot.savePath ?? ''),
    state,
    ...(snapshot.stateReason ? { stateReason: String(snapshot.stateReason) } : {}),
    progress,
    capabilities: normalizeCapabilities(snapshot, state),
    receivedBytes: progress.receivedBytes,
    totalBytes: progress.totalBytes ?? 0,
    bytesPerSecond: progress.bytesPerSecond,
    status: statusFromSnapshotState(state),
    startedAt,
    ...(completedAt !== undefined ? { completedAt } : {}),
    ...(importedAt !== undefined ? { importedAt } : {}),
  }
}

function isNewProgressingDownload(item: DownloadItem): boolean {
  try {
    return item.getState() === 'progressing'
  } catch {
    return true
  }
}

export class DownloadService {
  private readonly installedSessions = new WeakSet<Session>()
  private readonly sessionContexts = new WeakMap<SnapshotSession, DownloadSessionContext>()
  private readonly sessionScopes = new WeakMap<SnapshotSession, string>()
  private readonly sessionRefs = new Set<SnapshotSession>()
  private readonly recordSessions = new Map<string, SnapshotSession>()
  private readonly recordItems = new Map<string, DownloadItem>()
  private readonly recordScopes = new Map<string, string>()
  private readonly records = new Map<string, DownloadRecord>()
  private readonly updateListeners = new Set<DownloadUpdateListener>()
  private readonly testActionLog: DownloadTestActionLogEntry[] = []
  private resolveWindowScope: DownloadWindowScopeResolver = () => null

  subscribe(listener: DownloadUpdateListener): () => void {
    this.updateListeners.add(listener)
    return () => {
      this.updateListeners.delete(listener)
    }
  }

  setWindowScopeResolver(resolver: DownloadWindowScopeResolver): void {
    this.resolveWindowScope = resolver
  }

  installSession(ses: Session, scopeId: string): void
  installSession(ses: Session, scopeId: string, context: DownloadSessionContext): void
  installSession(ses: Session, scopeId: string, context: DownloadSessionContext = {}): void {
    const snapshotSession = ses as SnapshotSession
    this.sessionScopes.set(snapshotSession, scopeId)
    const existingContext = this.sessionContexts.get(snapshotSession) ?? {}
    const importedDownloadHistoryAtMs =
      normalizeEpochMs(context.importedDownloadHistoryAtMs) ??
      existingContext.importedDownloadHistoryAtMs
    const nextContext = {
      ...existingContext,
      ...(importedDownloadHistoryAtMs !== undefined ? { importedDownloadHistoryAtMs } : {}),
    }
    this.sessionContexts.set(snapshotSession, nextContext)

    if (this.installedSessions.has(ses)) {
      if (typeof snapshotSession.getDownloadSnapshots === 'function') {
        void this.hydrateSession(snapshotSession)
      }
      return
    }

    this.installedSessions.add(ses)
    this.sessionRefs.add(snapshotSession)

    ses.on('will-download', (_event, item) => {
      if (!isNewProgressingDownload(item)) return
      try {
        if (!item.getSavePath()) {
          item.setSavePath(resolveUniqueDownloadPath(item))
        }
      } catch {
        item.setSavePath(resolveUniqueDownloadPath(item))
      }

      if (typeof snapshotSession.getDownloadSnapshots === 'function') return

      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
      const initial = this.createRecord(id, item)
      this.records.set(id, initial)
      this.recordItems.set(id, item)
      this.recordSessions.set(id, snapshotSession)
      this.recordScopes.set(id, scopeId)
      this.emitUpdate(initial)

      item.on('updated', (_evt, state) => {
        const existing = this.records.get(id)
        if (!existing) return

        const status = statusFromUpdatedState(item, state)
        const progress = {
          receivedBytes: item.getReceivedBytes(),
          totalBytes: item.getTotalBytes() > 0 ? item.getTotalBytes() : null,
          bytesPerSecond: getCurrentBytesPerSecond(item),
          fraction: item.getTotalBytes() > 0
            ? Math.max(0, Math.min(1, item.getReceivedBytes() / item.getTotalBytes()))
            : null,
        }
        const next: DownloadRecord = {
          ...existing,
          filename: deriveDisplayFilename(item, existing.filename),
          savePath: item.getSavePath() || existing.savePath,
          state: snapshotStateFromStatus(status),
          progress,
          capabilities: defaultCapabilitiesForState(
            snapshotStateFromStatus(status),
            item.getSavePath() || existing.savePath,
          ),
          receivedBytes: progress.receivedBytes,
          totalBytes: progress.totalBytes ?? 0,
          bytesPerSecond: progress.bytesPerSecond,
          status,
        }
        this.records.set(id, next)
        this.emitUpdate(next)
      })

      item.once('done', (_evt, state) => {
        const existing = this.records.get(id)
        if (!existing) return

        const status = statusFromDoneState(state)
        const snapshotState = snapshotStateFromStatus(status)
        const progress = {
          receivedBytes: item.getReceivedBytes(),
          totalBytes: item.getTotalBytes() > 0 ? item.getTotalBytes() : null,
          bytesPerSecond: 0,
          fraction: item.getTotalBytes() > 0
            ? Math.max(0, Math.min(1, item.getReceivedBytes() / item.getTotalBytes()))
            : null,
        }
        const next: DownloadRecord = {
          ...existing,
          filename: deriveDisplayFilename(item, existing.filename),
          savePath: item.getSavePath() || existing.savePath,
          state: snapshotState,
          progress,
          capabilities: defaultCapabilitiesForState(
            snapshotState,
            item.getSavePath() || existing.savePath,
          ),
          receivedBytes: progress.receivedBytes,
          totalBytes: progress.totalBytes ?? 0,
          bytesPerSecond: 0,
          status,
          ...(snapshotState === 'completed' ? { completedAt: Date.now() } : {}),
        }
        this.records.set(id, next)
        this.emitUpdate(next)
      })
    })

    if (typeof snapshotSession.getDownloadSnapshots !== 'function') {
      return
    }

    snapshotSession.on('download-snapshot-updated', (_event, snapshot) => {
      this.upsertSnapshot(snapshotSession, snapshot)
    })
    snapshotSession.on('download-snapshot-removed', (_event, payload) => {
      if (payload?.id) this.removeLocalRecord(payload.id)
    })

    void this.hydrateSession(snapshotSession)
  }

  list(scopeId?: string | null): DownloadRecord[] {
    return Array.from(this.records.values())
      .filter((record) => !scopeId || this.recordScopes.get(record.id) === scopeId)
  }

  remove(id: string): boolean {
    const record = this.records.get(id)
    if (!record || !isTerminalDownload(record)) return false

    const session = this.recordSessions.get(id)
    const success = typeof session?.removeDownload === 'function'
      ? session.removeDownload(id)
      : true
    if (!success) return false

    this.removeLocalRecord(id)
    return true
  }

  clear(scopeId?: string | null): number {
    const terminalIds = Array.from(this.records.values())
      .filter((record) => !scopeId || this.recordScopes.get(record.id) === scopeId)
      .filter(isTerminalDownload)
      .map((record) => record.id)

    let delegatedCount = 0
    for (const session of this.sessionRefs) {
      if (scopeId && this.sessionScopes.get(session) !== scopeId) continue
      if (typeof session.clearDownloadHistory === 'function') {
        delegatedCount += session.clearDownloadHistory()
      }
    }

    for (const id of terminalIds) {
      this.removeLocalRecord(id)
    }

    return Math.max(delegatedCount, terminalIds.length)
  }

  getTestActionLog(): DownloadTestActionLogEntry[] {
    return [...this.testActionLog]
  }

  clearTestActionLog(): void {
    this.testActionLog.length = 0
  }

  cancel(id: string): boolean {
    const record = this.records.get(id)
    const session = this.recordSessions.get(id)
    if (!record?.capabilities.canCancel) {
      return false
    }
    const item = this.recordItems.get(id)
    if (item) {
      try {
        item.cancel()
        return true
      } catch {
        return false
      }
    }
    if (typeof session?.cancelDownload !== 'function') return false
    return session.cancelDownload(id)
  }

  pause(id: string): boolean {
    const record = this.records.get(id)
    const session = this.recordSessions.get(id)
    if (!record?.capabilities.canPause) {
      return false
    }
    const item = this.recordItems.get(id)
    if (item) {
      try {
        item.pause()
        return true
      } catch {
        return false
      }
    }
    if (typeof session?.pauseDownload !== 'function') return false
    return session.pauseDownload(id)
  }

  resume(id: string): boolean {
    const record = this.records.get(id)
    const session = this.recordSessions.get(id)
    if (!record?.capabilities.canResume) {
      return false
    }
    const item = this.recordItems.get(id)
    if (item) {
      try {
        item.resume()
        return true
      } catch {
        return false
      }
    }
    if (typeof session?.resumeDownload !== 'function') return false
    return session.resumeDownload(id)
  }

  showInFolder(id: string): boolean {
    const record = this.records.get(id)
    if (!record?.capabilities.canShowInFolder) return false

    const target = record.savePath || record.filename
    if (!target) return false
    if (process.env.BSHELL_DOWNLOAD_ACTIONS_FAKE === '1') {
      this.testActionLog.push({ action: 'show-in-folder', id, target })
      return true
    }

    const session = this.recordSessions.get(id)
    if (typeof session?.showDownloadInFolder === 'function') {
      return session.showDownloadInFolder(id)
    }

    shell.showItemInFolder(target)
    return true
  }

  open(id: string): boolean {
    const record = this.records.get(id)
    if (!record?.capabilities.canOpen) return false

    const target = record.savePath || ''
    if (!target) return false
    if (process.env.BSHELL_DOWNLOAD_ACTIONS_FAKE === '1') {
      this.testActionLog.push({ action: 'open', id, target })
      return true
    }

    const session = this.recordSessions.get(id)
    if (typeof session?.openDownload === 'function') {
      return session.openDownload(id)
    }

    void shell.openPath(target)
    return true
  }

  async getFileIconDataUrl(id: string): Promise<string | null> {
    const record = this.records.get(id)
    if (!record) return null
    const target = record.savePath || record.filename
    if (!target) return null

    try {
      const icon = await app.getFileIcon(target, { size: 'small' })
      return icon.isEmpty() ? null : icon.toDataURL()
    } catch {
      return null
    }
  }

  private async hydrateSession(session: SnapshotSession): Promise<void> {
    try {
      const snapshots = await session.getDownloadSnapshots?.()
      if (!snapshots) return
      for (const snapshot of snapshots) {
        this.upsertSnapshot(session, snapshot)
      }
    } catch (error) {
      console.warn('[downloads] failed to hydrate download snapshots', error)
    }
  }

  private upsertSnapshot(session: SnapshotSession, snapshot: DownloadSnapshot): void {
    const record = normalizeSnapshot(snapshot, this.sessionContexts.get(session))
    if (!record) return
    this.records.set(record.id, record)
    this.recordSessions.set(record.id, session)
    const scopeId = this.sessionScopes.get(session)
    if (scopeId) {
      this.recordScopes.set(record.id, scopeId)
    }
    this.emitUpdate(record)
  }

  private removeLocalRecord(id: string): void {
    const scopeId = this.recordScopes.get(id) ?? null
    const existed = this.records.delete(id)
    this.recordSessions.delete(id)
    this.recordItems.delete(id)
    this.recordScopes.delete(id)
    if (existed) {
      this.emitRemoved(id, scopeId)
    }
  }

  private emitUpdate(record: DownloadRecord): void {
    const scopeId = this.recordScopes.get(record.id) ?? null
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && this.shouldNotifyWindow(window, scopeId)) {
        window.webContents.send(DOWNLOADS_UPDATED_EVENT, record)
      }
    }

    this.emitServiceChanged(record, scopeId)
  }

  private emitRemoved(id: string, scopeId: string | null): void {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && this.shouldNotifyWindow(window, scopeId)) {
        window.webContents.send(DOWNLOADS_REMOVED_EVENT, { id })
      }
    }

    this.emitServiceChanged(null, scopeId)
  }

  private shouldNotifyWindow(window: BrowserWindow, scopeId: string | null): boolean {
    return !scopeId || this.resolveWindowScope(window) === scopeId
  }

  private emitServiceChanged(record: DownloadRecord | null, scopeId: string | null): void {
    for (const listener of this.updateListeners) {
      try {
        listener(record, scopeId)
      } catch {
        // Listener errors must not interrupt Electron's download lifecycle.
      }
    }
  }

  private createRecord(id: string, item: DownloadItem): DownloadRecord {
    const status = item.isPaused() ? 'paused' : 'progressing'
    const state = snapshotStateFromStatus(status)
    const receivedBytes = item.getReceivedBytes()
    const rawTotalBytes = item.getTotalBytes()
    const totalBytes = rawTotalBytes > 0 ? rawTotalBytes : null
    const progress = {
      receivedBytes,
      totalBytes,
      bytesPerSecond: getCurrentBytesPerSecond(item),
      fraction: totalBytes === null ? null : Math.max(0, Math.min(1, receivedBytes / totalBytes)),
    }

    return {
      id,
      url: item.getURL(),
      filename: deriveDisplayFilename(item, deriveFilename(item)),
      savePath: item.getSavePath() || '',
      state,
      progress,
      capabilities: defaultCapabilitiesForState(state, item.getSavePath() || ''),
      receivedBytes,
      totalBytes: totalBytes ?? 0,
      bytesPerSecond: progress.bytesPerSecond,
      status,
      startedAt: Date.now(),
    }
  }
}

export const downloadService = new DownloadService()
