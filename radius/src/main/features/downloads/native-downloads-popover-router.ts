import { BrowserWindow, type WebContents } from 'electron'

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
  getVisibleTrayDownloads,
  isActiveDownload,
} from '@shared/downloads/visibility'

import {
  createMacNativeDownloadsBridge,
  type MacNativeDownloadsBridge,
} from './native-downloads-bridge'
import { downloadService } from './download-service'
import { getNativeBrowserShellBridge } from '@main/features/native-shell/native-browser-shell-bridge'
import { getNativeBrowserShellIdForWebContents } from '@main/features/native-shell/native-browser-shell'

const THROTTLE_MS = 500

type ActiveDownloadsPresenter =
  | { kind: 'swift'; shellId: string }
  | { kind: 'legacy' }

function getDownloadSecondaryText(item: DownloadRecord): string {
  if (item.lifecycleStage === 'waiting-for-decision') {
    const kind = item.safety?.warningKind
    return kind && kind !== 'none' ? `Waiting for ${kind} decision` : 'Waiting for decision'
  }
  if (item.lifecycleStage === 'finalizing') {
    return 'Finalizing'
  }
  if (item.lifecycleStage === 'missing') {
    return 'File missing'
  }
  if (item.lifecycleStage === 'completed-opened') {
    return 'Opened'
  }
  if (item.lifecycleStage === 'interrupted-resumable') {
    return item.stateReason ? `Interrupted • ${item.stateReason}` : 'Interrupted • Can resume'
  }
  if (item.state === 'active' || item.state === 'paused') {
    return getProgressText(item)
  }
  if (item.state === 'interrupted' || item.state === 'cancelled' || item.state === 'failed') {
    return item.state.charAt(0).toUpperCase() + item.state.slice(1)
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
  const { progress } = item

  if (item.state === 'paused') {
    const sizeLabel = progress.totalBytes !== null
      ? `${formatBytes(progress.receivedBytes)}/${formatBytes(progress.totalBytes)}`
      : formatBytes(progress.receivedBytes)
    return `Paused • ${sizeLabel}`
  }

  const parts: string[] = []

  if (progress.totalBytes !== null) {
    parts.push(`${formatBytes(progress.receivedBytes)}/${formatBytes(progress.totalBytes)}`)
  } else {
    parts.push(`${formatBytes(progress.receivedBytes)} downloaded`)
  }

  if (progress.bytesPerSecond > 0) {
    const etaSeconds = progress.timeRemainingSeconds ??
      (progress.totalBytes !== null
        ? (progress.totalBytes - progress.receivedBytes) / progress.bytesPerSecond
        : Number.NaN)
    if (etaSeconds > 0 && etaSeconds < 360000) {
      parts.push(formatEta(etaSeconds))
    } else {
      parts.push(`${formatBytes(progress.bytesPerSecond)}/s`)
    }
  }

  return parts.join(' • ')
}

function toNativeItem(item: DownloadRecord, cachedIconUrl: string): NativeDownloadItem {
  const progress = item.progress.fraction ??
    (item.state === 'active' || item.lifecycleStage === 'waiting-for-decision' ? 0.14 : 0)
  const filePath = item.capabilities.canOpen
    ? (item.file?.targetPath || item.file?.savePath || item.savePath).trim()
    : ''

  return {
    id: item.id,
    filename: item.filename,
    ...(filePath ? { filePath } : {}),
    secondaryText: getDownloadSecondaryText(item),
    status: item.status,
    progress,
    fileIconDataUrl: cachedIconUrl,
    canPause: item.capabilities.canPause,
    canResume: item.capabilities.canResume,
    canCancel: item.capabilities.canCancel,
    canOpen: item.capabilities.canOpen,
    canShowInFolder: item.capabilities.canShowInFolder,
  }
}

class NativeDownloadsPopoverRouter {
  private bridge: MacNativeDownloadsBridge | null = null
  private unsubscribe: (() => void) | null = null
  private throttleTimer: ReturnType<typeof setTimeout> | null = null
  private pendingUpdate = false
  private iconCache = new Map<string, string>()
  private activeScopeId: string | null = null
  private activeWindowId: number | null = null
  private visibleDownloadKeys: string[] = []
  private activePresenter: ActiveDownloadsPresenter | null = null

  private getBridge(): MacNativeDownloadsBridge {
    if (!this.bridge) {
      this.bridge = createMacNativeDownloadsBridge()
    }
    return this.bridge
  }

  isAvailable(): boolean {
    if (process.platform !== 'darwin') return false
    return getNativeBrowserShellBridge().isDownloadsPopoverAvailable()
      || this.getBridge().isAvailable()
  }

  async show(
    sender: WebContents,
    anchorX: number,
    anchorY: number,
    scopeId: string | null,
    browserSurface?: DownloadsBrowserSurface,
  ): Promise<DownloadsShowNativePopoverResponse> {
    const surfaceResponse = browserSurface ? { browserSurface } : {}
    const activeWindow = BrowserWindow.fromWebContents(sender)
      ?? BrowserWindow.getFocusedWindow()
    if (!activeWindow) return { success: false, ...surfaceResponse }

    this.close()
    this.activeScopeId = scopeId
    this.activeWindowId = activeWindow.id
    const recent = this.getRecentDownloads()
    const snapshot = await this.buildSnapshot(recent)
    const nativeShellBridge = getNativeBrowserShellBridge()
    const nativeShellId = getNativeBrowserShellIdForWebContents(sender)
    const useSwiftPresenter = Boolean(
      process.env.RADIUS_SWIFT_DOWNLOADS !== '0'
      && nativeShellId
      && nativeShellBridge.isDownloadsPopoverAvailable(),
    )
    let presenter: ActiveDownloadsPresenter | null = null
    let opened = false
    if (useSwiftPresenter && nativeShellId) {
      opened = nativeShellBridge.showDownloadsPopover(
        nativeShellId,
        snapshot,
        (action) => { void this.handleAction(action) },
      )
      if (opened) presenter = { kind: 'swift', shellId: nativeShellId }
    }
    if (
      !opened
      && process.env.RADIUS_NATIVE_DOWNLOADS_FALLBACK !== '0'
    ) {
      const bridge = this.getBridge()
      if (bridge.isAvailable()) {
        opened = bridge.showPopover(snapshot, anchorX, anchorY, {
          onAction: (action) => { void this.handleAction(action) },
        })
        if (opened) presenter = { kind: 'legacy' }
      }
    }

    if (opened && presenter) {
      this.activePresenter = presenter
      this.visibleDownloadKeys = recent.map((download) => this.getStructureKey(download))
      this.startListening()
    } else {
      this.clearActiveContext()
    }

    return { success: opened, ...surfaceResponse }
  }

  close(): { success: boolean } {
    const presenter = this.activePresenter
    this.stopListening()
    if (presenter?.kind === 'swift') {
      return {
        success: getNativeBrowserShellBridge().hideDownloadsPopover(
          presenter.shellId,
        ),
      }
    }
    return { success: this.getBridge().closePopover() }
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
    this.activePresenter = null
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
    const presenter = this.activePresenter
    if (!presenter || !this.isPresenterVisible(presenter)) {
      this.stopListening()
      return
    }

    const recent = this.getRecentDownloads()
    const currentKeys = recent.map((download) => this.getStructureKey(download))
    const structureChanged =
      currentKeys.length !== this.visibleDownloadKeys.length ||
      currentKeys.some((key, index) => key !== this.visibleDownloadKeys[index])

    if (structureChanged) {
      const snapshot = await this.buildSnapshot(recent)
      this.visibleDownloadKeys = currentKeys
      this.updatePresenter(presenter, snapshot)
      return
    }

    const downloads = await this.buildNativeItems(recent)
    this.updatePresenter(presenter, { downloads })
  }

  private isPresenterVisible(presenter: ActiveDownloadsPresenter): boolean {
    if (presenter.kind === 'swift') {
      return getNativeBrowserShellBridge().isDownloadsPopoverVisible(
        presenter.shellId,
      )
    }
    return this.getBridge().isVisible()
  }

  private updatePresenter(
    presenter: ActiveDownloadsPresenter,
    snapshot: NativeDownloadsSnapshot,
  ): boolean {
    if (presenter.kind === 'swift') {
      return getNativeBrowserShellBridge().updateDownloadsPopover(
        presenter.shellId,
        snapshot,
      )
    }
    return this.getBridge().updatePopover(snapshot)
  }

  private getRecentDownloads(): DownloadRecord[] {
    return getVisibleTrayDownloads(downloadService.list(this.activeScopeId))
  }

  private getStructureKey(download: DownloadRecord): string {
    const caps = download.capabilities
    return [
      download.id,
      download.state,
      download.lifecycleStage,
      caps.canPause,
      caps.canResume,
      caps.canCancel,
      caps.canOpen,
      caps.canShowInFolder,
    ].join(':')
  }

  private async buildSnapshot(items: DownloadRecord[]): Promise<NativeDownloadsSnapshot> {
    const downloads = await this.buildNativeItems(items)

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
    if (isActiveDownload(item)) {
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
        this.close()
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
