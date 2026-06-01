import { BrowserWindow } from 'electron'

import {
  DOWNLOADS_NATIVE_CLEARED_EVENT,
  DOWNLOADS_NATIVE_POPOVER_CLOSED_EVENT,
  DOWNLOADS_NATIVE_VIEW_ALL_EVENT,
} from '@shared/downloads/contracts'
import type {
  DownloadsBrowserSurface,
  DownloadsShowNativePopoverResponse,
} from '@shared/downloads/contracts'
import type {
  DownloadRecord,
  NativeDownloadsAction,
  NativeDownloadsSnapshot,
  NativeDownloadItem,
} from '@shared/downloads/types'

import {
  createMacNativeDownloadsBridge,
  type MacNativeDownloadsBridge,
} from './native-downloads-bridge'
import { downloadService } from './download-service'

const THROTTLE_MS = 500

function getDownloadSecondaryText(item: DownloadRecord): string {
  if (item.status === 'progressing' || item.status === 'paused') {
    return getProgressText(item)
  }
  if (item.status === 'interrupted' || item.status === 'cancelled' || item.status === 'failed') {
    return item.status.charAt(0).toUpperCase() + item.status.slice(1)
  }
  const extension = item.filename.split('.').pop()?.trim().toLowerCase()
  return extension || 'file'
}

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let nextValue = value
  let unitIndex = 0
  while (nextValue >= 1024 && unitIndex < units.length - 1) {
    nextValue /= 1024
    unitIndex += 1
  }
  const digits = unitIndex === 0 ? 0 : 1
  return `${nextValue.toFixed(digits)} ${units[unitIndex]}`
}

function formatEta(seconds: number): string {
  if (seconds < 60) return `${Math.ceil(seconds)}s`
  if (seconds < 3600) {
    const mins = Math.floor(seconds / 60)
    const secs = Math.ceil(seconds % 60)
    return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`
  }
  const hrs = Math.floor(seconds / 3600)
  const mins = Math.ceil((seconds % 3600) / 60)
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`
}

function getProgressText(item: DownloadRecord): string {
  if (item.status === 'paused') {
    const sizeLabel = item.totalBytes > 0
      ? `${formatBytes(item.receivedBytes)}/${formatBytes(item.totalBytes)}`
      : formatBytes(item.receivedBytes)
    return `Paused • ${sizeLabel}`
  }

  const parts: string[] = []

  if (item.totalBytes > 0) {
    parts.push(`${formatBytes(item.receivedBytes)}/${formatBytes(item.totalBytes)}`)
  } else {
    parts.push(formatBytes(item.receivedBytes))
  }

  if (item.bytesPerSecond > 0 && item.totalBytes > 0) {
    const remaining = item.totalBytes - item.receivedBytes
    const etaSeconds = remaining / item.bytesPerSecond
    if (etaSeconds > 0 && etaSeconds < 360000) {
      parts.push(formatEta(etaSeconds))
    }
  }

  return parts.join(' • ')
}

function toNativeItem(item: DownloadRecord, cachedIconUrl: string): NativeDownloadItem {
  const progress = item.totalBytes > 0
    ? item.receivedBytes / item.totalBytes
    : item.status === 'progressing' ? 0.14 : 0

  return {
    id: item.id,
    filename: item.filename,
    secondaryText: getDownloadSecondaryText(item),
    status: item.status,
    progress,
    fileIconDataUrl: cachedIconUrl,
  }
}

function isDownloadActive(item: DownloadRecord): boolean {
  return item.status === 'progressing' || item.status === 'paused'
}

class NativeDownloadsPopoverRouter {
  private bridge: MacNativeDownloadsBridge | null = null
  private unsubscribe: (() => void) | null = null
  private throttleTimer: ReturnType<typeof setTimeout> | null = null
  private pendingUpdate = false
  private iconCache = new Map<string, string>()
  private visibleDownloadIds: string[] = []
  private activeScopeId: string | null = null
  private activeWindowId: number | null = null

  private getBridge(): MacNativeDownloadsBridge {
    if (!this.bridge) {
      this.bridge = createMacNativeDownloadsBridge()
    }
    return this.bridge
  }

  isAvailable(): boolean {
    if (process.platform !== 'darwin') return false
    return this.getBridge().isAvailable()
  }

  async show(
    anchorX: number,
    anchorY: number,
    scopeId: string | null,
    browserSurface?: DownloadsBrowserSurface,
  ): Promise<DownloadsShowNativePopoverResponse> {
    const surfaceResponse = browserSurface ? { browserSurface } : {}
    const bridge = this.getBridge()
    if (!bridge.isAvailable()) return { success: false, ...surfaceResponse }

    const activeWindow = BrowserWindow.getFocusedWindow()
    if (!activeWindow) return { success: false, ...surfaceResponse }

    this.activeScopeId = scopeId
    this.activeWindowId = activeWindow.id
    const snapshot = await this.buildFullSnapshot()
    const opened = bridge.showPopover(snapshot, anchorX, anchorY, {
      onAction: (action) => {
        void this.handleAction(action)
      },
    })

    if (opened) {
      this.visibleDownloadIds = snapshot.downloads.map((download) => download.id)
      this.startListening()
    } else {
      this.clearActiveContext()
    }

    return { success: opened, ...surfaceResponse }
  }

  close(): { success: boolean } {
    const bridge = this.getBridge()
    this.stopListening()
    return { success: bridge.closePopover() }
  }

  private startListening(): void {
    const scopeId = this.activeScopeId
    this.stopListening({ clearActiveContext: false })
    this.unsubscribe = downloadService.subscribe((_record, updatedScopeId) => {
      if (scopeId && updatedScopeId !== scopeId) return
      this.scheduleUpdate()
    })
  }

  private stopListening(options: { clearActiveContext?: boolean } = {}): void {
    if (this.unsubscribe) {
      this.unsubscribe()
      this.unsubscribe = null
    }
    if (this.throttleTimer) {
      clearTimeout(this.throttleTimer)
      this.throttleTimer = null
    }
    this.pendingUpdate = false
    if (options.clearActiveContext === false) return
    this.clearActiveContext()
  }

  private clearActiveContext(): void {
    this.activeScopeId = null
    this.activeWindowId = null
  }

  private scheduleUpdate(): void {
    this.pendingUpdate = true
    if (this.throttleTimer) return
    this.throttleTimer = setTimeout(() => {
      this.throttleTimer = null
      if (!this.pendingUpdate) return
      this.pendingUpdate = false
      void this.flushUpdate()
    }, THROTTLE_MS)
  }

  private async flushUpdate(): Promise<void> {
    const bridge = this.getBridge()
    if (!bridge.isVisible()) {
      this.stopListening()
      return
    }

    const recent = this.getRecentDownloads()
    const currentIds = recent.map((download) => download.id)
    const structureChanged =
      currentIds.length !== this.visibleDownloadIds.length ||
      currentIds.some((id, index) => id !== this.visibleDownloadIds[index])

    if (structureChanged) {
      const snapshot = await this.buildFullSnapshot()
      this.visibleDownloadIds = snapshot.downloads.map((download) => download.id)
      bridge.updatePopover(snapshot)
      return
    }

    const downloads = await this.buildNativeItems(recent)
    bridge.updatePopover({ downloads })
  }

  private getRecentDownloads(): DownloadRecord[] {
    return downloadService
      .list(this.activeScopeId)
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, 5)
  }

  private async buildFullSnapshot(): Promise<NativeDownloadsSnapshot> {
    const downloads = await this.buildNativeItems(this.getRecentDownloads())

    return { downloads }
  }

  private async buildNativeItems(items: DownloadRecord[]): Promise<NativeDownloadItem[]> {
    return Promise.all(
      items.map(async (item) =>
        toNativeItem(item, await this.resolveFileIconDataUrl(item)),
      ),
    )
  }

  private async resolveFileIconDataUrl(item: DownloadRecord): Promise<string> {
    if (isDownloadActive(item)) {
      return this.iconCache.get(item.id) ?? ''
    }

    const cachedIconUrl = this.iconCache.get(item.id)
    if (cachedIconUrl) {
      return cachedIconUrl
    }

    try {
      const iconUrl = (await downloadService.getFileIconDataUrl(item.id)) ?? ''
      this.iconCache.set(item.id, iconUrl)
      return iconUrl
    } catch {
      this.iconCache.set(item.id, '')
      return ''
    }
  }

  private async handleAction(action: NativeDownloadsAction): Promise<void> {
    switch (action.type) {
      case 'clear':
        downloadService.clear(this.activeScopeId)
        this.sendToActiveWindow(DOWNLOADS_NATIVE_CLEARED_EVENT)
        this.close()
        return
      case 'open':
        downloadService.open(action.id)
        return
      case 'show-in-folder':
        downloadService.showInFolder(action.id)
        return
      case 'cancel':
        downloadService.cancel(action.id)
        return
      case 'pause':
        downloadService.pause(action.id)
        return
      case 'resume':
        downloadService.resume(action.id)
        return
      case 'view-all': {
        const activeWindow = BrowserWindow.getFocusedWindow()
        if (activeWindow && !activeWindow.isDestroyed()) {
          activeWindow.webContents.send(DOWNLOADS_NATIVE_VIEW_ALL_EVENT)
        }
        return
      }
      case 'popover-closed':
        this.sendToActiveWindow(DOWNLOADS_NATIVE_POPOVER_CLOSED_EVENT)
        this.stopListening()
        return
      case 'noop':
      default:
        return
    }
  }

  private sendToActiveWindow(channel: string): void {
    const window = this.activeWindowId === null ? null : BrowserWindow.fromId(this.activeWindowId)
    if (window && !window.isDestroyed()) {
      window.webContents.send(channel)
    }
  }
}

export const nativeDownloadsPopoverRouter = new NativeDownloadsPopoverRouter()
