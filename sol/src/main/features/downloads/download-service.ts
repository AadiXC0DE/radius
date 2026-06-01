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
  DOWNLOADS_UPDATED_EVENT,
  type DownloadTestActionLogEntry,
} from '@shared/downloads/contracts'
import type {
  DownloadRecord,
  DownloadStatus,
} from '@shared/downloads/types'

type DownloadRecordInternal = DownloadRecord & { item: DownloadItem }

export type DownloadUpdateListener = (record: DownloadRecord) => void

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

export class DownloadService {
  private readonly installedSessions = new WeakSet<Session>()
  private readonly records = new Map<string, DownloadRecordInternal>()
  private readonly updateListeners = new Set<DownloadUpdateListener>()
  private readonly testActionLog: DownloadTestActionLogEntry[] = []

  subscribe(listener: DownloadUpdateListener): () => void {
    this.updateListeners.add(listener)
    return () => {
      this.updateListeners.delete(listener)
    }
  }

  installSession(ses: Session): void {
    if (this.installedSessions.has(ses)) return
    this.installedSessions.add(ses)

    ses.on('will-download', (_event, item) => {
      const resolvedSavePath = resolveUniqueDownloadPath(item)
      item.setSavePath(resolvedSavePath)

      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
      const initial = this.createRecord(id, item)
      this.records.set(id, { ...initial, item })
      this.emitUpdate(initial)

      item.on('updated', (_evt, state) => {
        const existing = this.records.get(id)
        if (!existing) return

        const { item: _item, ...serializableExisting } = existing
        const next: DownloadRecord = {
          ...serializableExisting,
          filename: deriveDisplayFilename(item, serializableExisting.filename),
          status: statusFromUpdatedState(item, state),
          receivedBytes: item.getReceivedBytes(),
          totalBytes: item.getTotalBytes(),
          bytesPerSecond: getCurrentBytesPerSecond(item),
          savePath: item.getSavePath() || serializableExisting.savePath,
        }
        this.records.set(id, { ...next, item })
        this.emitUpdate(next)
      })

      item.once('done', (_evt, state) => {
        const existing = this.records.get(id)
        if (!existing) return

        const { item: _item, ...serializableExisting } = existing
        const next: DownloadRecord = {
          ...serializableExisting,
          filename: deriveDisplayFilename(item, serializableExisting.filename),
          status: statusFromDoneState(state),
          receivedBytes: item.getReceivedBytes(),
          totalBytes: item.getTotalBytes(),
          bytesPerSecond: 0,
          savePath: item.getSavePath() || serializableExisting.savePath,
        }
        this.records.set(id, { ...next, item })
        this.emitUpdate(next)
      })
    })
  }

  list(): DownloadRecord[] {
    return Array.from(this.records.values()).map(({ item: _item, ...rest }) => rest)
  }

  remove(id: string): boolean {
    return this.records.delete(id)
  }

  clear(): number {
    const count = this.records.size
    this.records.clear()
    return count
  }

  getTestActionLog(): DownloadTestActionLogEntry[] {
    return [...this.testActionLog]
  }

  clearTestActionLog(): void {
    this.testActionLog.length = 0
  }

  cancel(id: string): boolean {
    const record = this.records.get(id)
    if (!record) return false
    try {
      record.item.cancel()
      return true
    } catch {
      return false
    }
  }

  pause(id: string): boolean {
    const record = this.records.get(id)
    if (!record) return false
    try {
      record.item.pause()
      return true
    } catch {
      return false
    }
  }

  resume(id: string): boolean {
    const record = this.records.get(id)
    if (!record) return false
    try {
      record.item.resume()
      return true
    } catch {
      return false
    }
  }

  showInFolder(id: string): boolean {
    const record = this.records.get(id)
    if (!record) return false
    const target = record.savePath || record.filename
    if (!target) return false
    if (process.env.BSHELL_DOWNLOAD_ACTIONS_FAKE === '1') {
      this.testActionLog.push({ action: 'show-in-folder', id, target })
      return true
    }
    shell.showItemInFolder(target)
    return true
  }

  open(id: string): boolean {
    const record = this.records.get(id)
    if (!record) return false
    const target = record.savePath || ''
    if (!target) return false
    if (process.env.BSHELL_DOWNLOAD_ACTIONS_FAKE === '1') {
      this.testActionLog.push({ action: 'open', id, target })
      return true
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

  private createRecord(id: string, item: DownloadItem): DownloadRecord {
    return {
      id,
      url: item.getURL(),
      filename: deriveDisplayFilename(item, deriveFilename(item)),
      savePath: item.getSavePath() || '',
      receivedBytes: item.getReceivedBytes(),
      totalBytes: item.getTotalBytes(),
      bytesPerSecond: getCurrentBytesPerSecond(item),
      status: item.isPaused() ? 'paused' : 'progressing',
      startedAt: Date.now(),
    }
  }

  private emitUpdate(record: DownloadRecord): void {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        window.webContents.send(DOWNLOADS_UPDATED_EVENT, record)
      }
    }

    for (const listener of this.updateListeners) {
      try {
        listener(record)
      } catch {
        // Listener errors must not interrupt Electron's download lifecycle.
      }
    }
  }
}

export const downloadService = new DownloadService()
