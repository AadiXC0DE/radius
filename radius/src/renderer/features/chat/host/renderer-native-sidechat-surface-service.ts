import { buildRadiusCoreChatPageUrl } from '@shared/chat/chat-url'
import type { BrowserShellBrowserViewContext } from '@shared/chat/contracts'
import {
  rendererNativeBrowserShellModeStore,
} from '@renderer/features/native-shell/native-browser-shell-mode'
import { getRendererNativeBrowserShellId } from '@renderer/features/native-shell/native-browser-shell-session'
import { radiusContentWebPreferences } from '@renderer/features/tabs/runtime/content-web-preferences'
import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'
import type { ChatInternalPageBridgeAuxiliarySurface } from '@renderer/features/tabs/runtime/renderer-chat-internal-page-bridge-service'
import {
  rendererChatShellService,
  type RendererChatShellSnapshot,
} from './renderer-chat-shell-service'

const ATTACH_RETRY_COUNT = 80
const ATTACH_RETRY_DELAY_MS = 50

export interface RendererNativeSidechatSurfaceInput {
  enabled: boolean
  mode: 'closed' | 'docked' | 'fullscreen'
  conversationId: string | null
  browserTabId: number | null
  browserViewContext: BrowserShellBrowserViewContext | null
}

export interface RendererNativeSidechatSurfaceHost {
  attach: (request: {
    shellId: string
    kind: 'sidechat'
    webContentsHandleId: number
  }) => Promise<boolean>
  create: (options: Parameters<typeof window.webContents.create>[0]) => WebContentsHandle
  detach: (request: {
    shellId: string
    kind: 'sidechat'
    webContentsHandleId: number
  }) => Promise<boolean>
  getContentPreloadPath: () => string | undefined
  getShellId: () => string
  setTestSurface: (surface: WebContentsHandle | null) => void
  wait: (delayMs: number) => Promise<void>
}

export interface RendererNativeSidechatModeSource {
  getSnapshot: () => { mode: string }
  subscribe: (listener: () => void) => () => void
}

export interface RendererNativeSidechatBindingSource {
  getSnapshot: () => RendererChatShellSnapshot
  subscribe: (listener: () => void) => () => void
}

interface SidechatSurfaceRecord {
  attached: boolean
  binding: ChatInternalPageBridgeAuxiliarySurface['binding']
  cleanups: Array<() => void>
  handle: WebContentsHandle
  request: {
    shellId: string
    kind: 'sidechat'
    webContentsHandleId: number
  }
}

function sidechatPageUrl(
  conversationId: string,
  surfaceId: string,
  browserViewId: string,
): string {
  const url = new URL(buildRadiusCoreChatPageUrl(conversationId))
  url.searchParams.set('surfaceId', surfaceId)
  url.searchParams.set('surfaceKind', 'sidechat')
  url.searchParams.set('browserViewId', browserViewId)
  return url.toString()
}

function createWindowSidechatSurfaceHost(): RendererNativeSidechatSurfaceHost {
  return {
    attach: (request) => window.browserShell.attachNativeBrowserShellContentSurface(request),
    create: (options) => window.webContents.create(options),
    detach: (request) => window.browserShell.detachNativeBrowserShellContentSurface(request),
    getContentPreloadPath: () => window.browserShell.getContentViewKeybindingsPreloadPath?.(),
    getShellId: getRendererNativeBrowserShellId,
    setTestSurface: (surface) => {
      if (!window.browserShell.isTestBridgeEnabled) return
      const testWindow = window as Window & { __radiusNativeSidechatSurface?: WebContentsHandle }
      if (surface) testWindow.__radiusNativeSidechatSurface = surface
      else delete testWindow.__radiusNativeSidechatSurface
    },
    wait: (delayMs) => new Promise((resolve) => window.setTimeout(resolve, delayMs)),
  }
}

/**
 * Window-lifetime owner of the detached Chromium surface used by native Chat.
 *
 * React still publishes the desired binding while its provider migration is in
 * progress, but holder creation, BrowserWindow attachment, navigation, crash
 * replacement, and teardown live here rather than in a component effect. The
 * holder is never inserted into Electron's TabStripModel.
 */
export class RendererNativeSidechatSurfaceService {
  private input: RendererNativeSidechatSurfaceInput = {
    enabled: false,
    mode: 'closed',
    conversationId: null,
    browserTabId: null,
    browserViewContext: null,
  }
  private record: SidechatSurfaceRecord | null = null
  private lastBinding: ChatInternalPageBridgeAuxiliarySurface['binding'] | null = null
  private snapshot: ChatInternalPageBridgeAuxiliarySurface | null = null
  private disposed = false
  private readonly listeners = new Set<() => void>()
  private readonly unsubscribeMode: (() => void) | null
  private readonly unsubscribeBinding: (() => void) | null

  constructor(
    private readonly host: RendererNativeSidechatSurfaceHost = createWindowSidechatSurfaceHost(),
    modeSource: RendererNativeSidechatModeSource | null = rendererNativeBrowserShellModeStore,
    bindingSource: RendererNativeSidechatBindingSource | null = rendererChatShellService,
  ) {
    const reconcile = (): void => {
      const binding = bindingSource?.getSnapshot()
      this.update({
        enabled: modeSource?.getSnapshot().mode === 'native',
        mode: binding?.mode ?? 'closed',
        conversationId: binding?.activeConversationId ?? null,
        browserTabId: binding?.activeBrowserTabId ?? null,
        browserViewContext: binding?.activeBrowserViewContext ?? null,
      })
    }
    this.unsubscribeMode = modeSource?.subscribe(reconcile) ?? null
    this.unsubscribeBinding = bindingSource?.subscribe(reconcile) ?? null
    if (modeSource || bindingSource) reconcile()
  }

  readonly getSnapshot = (): ChatInternalPageBridgeAuxiliarySurface | null => this.snapshot

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  update(input: RendererNativeSidechatSurfaceInput): void {
    if (this.disposed) return
    this.input = input
    if (!input.enabled) {
      this.lastBinding = null
      this.releaseRecord(this.record, true)
      return
    }

    const desired = this.desiredBinding(input)
    if (!desired) return
    this.lastBinding = desired
    if (!this.record || this.record.handle.isDestroyed) {
      this.releaseRecord(this.record, false)
      this.createRecord(desired)
      return
    }

    this.record.binding = desired
    this.publishRecord(this.record)
    const browserViewId = desired.browserViewContext?.id
    if (!browserViewId) return
    const desiredUrl = sidechatPageUrl(
      desired.conversationId,
      desired.surfaceId,
      browserViewId,
    )
    if (this.record.handle.url !== desiredUrl) {
      void this.record.handle.loadURL(desiredUrl)
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.unsubscribeMode?.()
    this.unsubscribeBinding?.()
    this.lastBinding = null
    this.releaseRecord(this.record, true)
    this.listeners.clear()
  }

  private desiredBinding(
    input: RendererNativeSidechatSurfaceInput,
  ): ChatInternalPageBridgeAuxiliarySurface['binding'] | null {
    if (
      input.mode === 'closed'
      || !input.conversationId
      || input.browserTabId === null
      || !input.browserViewContext
    ) return null
    return {
      surfaceId: `sidechat:${input.browserViewContext.id}`,
      surfaceKind: 'sidechat',
      conversationId: input.conversationId,
      browserTabId: input.browserTabId,
      browserViewContext: input.browserViewContext,
    }
  }

  private createRecord(
    binding: ChatInternalPageBridgeAuxiliarySurface['binding'],
  ): void {
    const browserViewId = binding.browserViewContext?.id
    if (!browserViewId) return
    const handle = this.host.create({
      url: sidechatPageUrl(binding.conversationId, binding.surfaceId, browserViewId),
      detached: true,
      initiallyHidden: true,
      allowPopups: true,
      allowChromeHistory: true,
      allowChromeSettings: true,
      allowChromeWebUI: true,
      webPreferences: radiusContentWebPreferences(),
      preloadPath: this.host.getContentPreloadPath(),
    })
    const record: SidechatSurfaceRecord = {
      attached: false,
      binding,
      cleanups: [],
      handle,
      request: {
        shellId: this.host.getShellId(),
        kind: 'sidechat',
        webContentsHandleId: handle.id,
      },
    }
    this.record = record
    this.installLifetimeListeners(record)
    this.host.setTestSurface(handle)
    this.publishRecord(record)
    void this.attachRecord(record)
  }

  private installLifetimeListeners(record: SidechatSurfaceRecord): void {
    const replace = (): void => {
      if (this.record !== record) return
      this.releaseRecord(record, true)
      const desired = this.desiredBinding(this.input) ?? this.lastBinding
      if (!this.disposed && desired && this.input.enabled) this.createRecord(desired)
    }
    record.handle.addEventListener('render-process-gone', replace)
    record.handle.addEventListener('destroyed', replace)
    record.cleanups.push(
      () => record.handle.removeEventListener?.('render-process-gone', replace),
      () => record.handle.removeEventListener?.('destroyed', replace),
    )
  }

  private async attachRecord(record: SidechatSurfaceRecord): Promise<void> {
    for (let attempt = 0; attempt < ATTACH_RETRY_COUNT; attempt += 1) {
      if (!this.isCurrent(record)) return
      try {
        if (await this.host.attach(record.request)) {
          if (!this.isCurrent(record)) {
            void this.host.detach(record.request).catch(() => {})
            return
          }
          record.attached = true
          return
        }
      } catch {
        // The AppKit shell may still be attaching; retry below.
      }
      await this.host.wait(ATTACH_RETRY_DELAY_MS)
    }
    if (this.isCurrent(record)) this.releaseRecord(record, true)
  }

  private isCurrent(record: SidechatSurfaceRecord): boolean {
    return !this.disposed && this.record === record && !record.handle.isDestroyed
  }

  private publishRecord(record: SidechatSurfaceRecord): void {
    this.publish({
      webContents: record.handle,
      binding: record.binding,
    })
  }

  private publish(snapshot: ChatInternalPageBridgeAuxiliarySurface | null): void {
    if (
      this.snapshot?.webContents === snapshot?.webContents
      && this.snapshot?.binding === snapshot?.binding
    ) return
    this.snapshot = snapshot
    for (const listener of this.listeners) listener()
  }

  private releaseRecord(record: SidechatSurfaceRecord | null, destroy: boolean): void {
    if (!record || this.record !== record) {
      if (!record) this.publish(null)
      return
    }
    this.record = null
    for (const cleanup of record.cleanups.splice(0)) cleanup()
    if (record.attached) void this.host.detach(record.request).catch(() => {})
    this.host.setTestSurface(null)
    this.publish(null)
    if (destroy && !record.handle.isDestroyed) record.handle.destroy()
  }
}

export const rendererNativeSidechatSurfaceService =
  new RendererNativeSidechatSurfaceService()
