import { isChatPageUrl } from '@shared/chat/chat-url'
import type {
  ChatBridgeWebContents,
  ChatCommandBridgeDeps,
  ChatCommandBridgeSurfaceBinding,
} from '../hooks/chat-command-bridge'
import type { BrowserTab } from './browser-tab-model'
import type { WebContentsHandle } from './tab-manager'

export interface ChatInternalPageBridgeAuxiliarySurface {
  webContents: ChatBridgeWebContents
  binding: ChatCommandBridgeSurfaceBinding
}

export interface RendererChatInternalPageBridgeInput {
  activeTab: BrowserTab | null
  activeWebContents: WebContentsHandle | null
  tabs: readonly BrowserTab[]
  getWebContentsById: (tabId: number | null | undefined) => WebContentsHandle | null
  deps: ChatCommandBridgeDeps
  runtimeSelectionRevision: number
  auxiliarySurface?: ChatInternalPageBridgeAuxiliarySurface | null
}

interface InstalledBridge {
  cleanup: () => void
  surfaceBinding: ChatCommandBridgeSurfaceBinding | null
  tabId: number | null
}

interface DesiredBridge {
  surfaceBinding: ChatCommandBridgeSurfaceBinding | null
  tabId: number | null
  webContents: ChatBridgeWebContents
}

export interface RendererChatInternalPageBridgeRuntime {
  debugRefresh: (payload: {
    webContentsIds: number[]
    runtimeSelectionRevision: number
  }) => void
  install: (
    webContents: ChatBridgeWebContents,
    getTab: () => BrowserTab | null,
    getDeps: () => ChatCommandBridgeDeps,
    options: { getSurfaceBinding?: () => ChatCommandBridgeSurfaceBinding | null },
  ) => () => void
  refresh: (webContentsId: number | null | undefined) => void
  postLatestAppearance: (webContents: ChatBridgeWebContents | null) => void
  registerAppearanceSurface: (webContents: ChatBridgeWebContents | null) => () => void
  subscribeReady: (
    listener: (event: { browserTabId: number }) => void,
  ) => () => void
}

function auxiliaryBindingSignature(
  surface: ChatInternalPageBridgeAuxiliarySurface | null | undefined,
): string {
  const binding = surface?.binding
  if (!surface || !binding) return ''
  return [
    surface.webContents.id,
    binding.surfaceId,
    binding.browserTabId,
    binding.conversationId,
    binding.browserViewContext?.id ?? '',
  ].join(':')
}

/**
 * Owns chat-page bridge installation and replacement for one renderer window.
 *
 * The React adapter still publishes runtime command dependencies, but listener
 * identity, per-WebContents ownership, and refresh fencing live here.
 */
export class RendererChatInternalPageBridgeService {
  private owner: object | null = null
  private input: RendererChatInternalPageBridgeInput | null = null
  private readonly installed = new Map<number, InstalledBridge>()
  private desiredSignature = ''
  private auxiliarySignature = ''
  private runtimeSelectionRevision: number | null = null
  private appearanceSurface: ChatBridgeWebContents | null = null
  private releaseAppearanceSurface: (() => void) | null = null
  private unsubscribeReady: (() => void) | null = null

  constructor(private readonly runtime: RendererChatInternalPageBridgeRuntime) {}

  update(owner: object, input: RendererChatInternalPageBridgeInput): void {
    if (this.owner !== owner) {
      this.releaseLifetime()
      this.owner = owner
      this.desiredSignature = ''
      this.auxiliarySignature = ''
      this.runtimeSelectionRevision = null
      this.unsubscribeReady = this.runtime.subscribeReady(({ browserTabId }) => {
        const webContents = this.input?.activeWebContents as ChatBridgeWebContents | null
        if (!webContents || webContents.id !== browserTabId) return
        this.runtime.postLatestAppearance(webContents)
      })
    }
    this.input = input
    this.reconcileAppearanceSurface(input.activeWebContents as ChatBridgeWebContents | null)
    const desired = this.desiredBridges(input)
    const nextDesiredSignature = desired
      .map((entry) => `${entry.webContents.id}:${entry.tabId ?? ''}`)
      .sort()
      .join('|')
    const nextAuxiliarySignature = auxiliaryBindingSignature(input.auxiliarySurface)
    const refreshAll = (
      nextDesiredSignature !== this.desiredSignature
      || input.runtimeSelectionRevision !== this.runtimeSelectionRevision
    )
    const refreshAuxiliary = (
      nextAuxiliarySignature !== this.auxiliarySignature
      && input.auxiliarySurface !== null
      && input.auxiliarySurface !== undefined
    )

    this.reconcile(desired)
    this.desiredSignature = nextDesiredSignature
    this.auxiliarySignature = nextAuxiliarySignature
    this.runtimeSelectionRevision = input.runtimeSelectionRevision

    if (refreshAll) {
      this.runtime.debugRefresh({
        webContentsIds: [...this.installed.keys()],
        runtimeSelectionRevision: input.runtimeSelectionRevision,
      })
      for (const webContentsId of this.installed.keys()) {
        this.runtime.refresh(webContentsId)
      }
    } else if (refreshAuxiliary) {
      this.runtime.refresh(input.auxiliarySurface?.webContents.id)
    }
  }

  release(owner: object): void {
    if (this.owner !== owner) return
    this.owner = null
    this.input = null
    this.desiredSignature = ''
    this.auxiliarySignature = ''
    this.runtimeSelectionRevision = null
    this.releaseLifetime()
  }

  private desiredBridges(input: RendererChatInternalPageBridgeInput): DesiredBridge[] {
    const desired: DesiredBridge[] = []
    const seenWebContentsIds = new Set<number>()
    if (input.activeWebContents) {
      desired.push({
        webContents: input.activeWebContents as ChatBridgeWebContents,
        tabId: input.activeTab?.tabId ?? null,
        surfaceBinding: null,
      })
      seenWebContentsIds.add(input.activeWebContents.id)
    }
    for (const tab of input.tabs) {
      const webContents = input.getWebContentsById(tab.tabId)
      if (!webContents || seenWebContentsIds.has(webContents.id)) continue
      const webContentsUrl = (webContents as { url?: string }).url ?? null
      if (!isChatPageUrl(webContentsUrl) && !isChatPageUrl(tab.url)) continue
      seenWebContentsIds.add(webContents.id)
      desired.push({
        webContents: webContents as ChatBridgeWebContents,
        tabId: tab.tabId,
        surfaceBinding: null,
      })
    }
    if (
      input.auxiliarySurface
      && !seenWebContentsIds.has(input.auxiliarySurface.webContents.id)
    ) {
      desired.push({
        webContents: input.auxiliarySurface.webContents,
        tabId: input.auxiliarySurface.binding.browserTabId,
        surfaceBinding: input.auxiliarySurface.binding,
      })
    }
    return desired
  }

  private reconcile(desired: readonly DesiredBridge[]): void {
    const desiredIds = new Set(desired.map((entry) => entry.webContents.id))
    for (const [webContentsId, entry] of [...this.installed]) {
      if (desiredIds.has(webContentsId)) continue
      this.installed.delete(webContentsId)
      entry.cleanup()
    }
    for (const desiredEntry of desired) {
      const existing = this.installed.get(desiredEntry.webContents.id)
      if (existing) {
        existing.tabId = desiredEntry.tabId ?? existing.tabId
        existing.surfaceBinding = desiredEntry.surfaceBinding
        continue
      }
      const entry: InstalledBridge = {
        tabId: desiredEntry.tabId,
        surfaceBinding: desiredEntry.surfaceBinding,
        cleanup: () => {},
      }
      entry.cleanup = this.runtime.install(
        desiredEntry.webContents,
        () => this.tabForEntry(entry),
        () => this.currentInput().deps,
        { getSurfaceBinding: () => entry.surfaceBinding },
      )
      this.installed.set(desiredEntry.webContents.id, entry)
    }
  }

  private tabForEntry(entry: InstalledBridge): BrowserTab | null {
    const input = this.currentInput()
    if (entry.tabId !== null) {
      return input.tabs.find((tab) => tab.tabId === entry.tabId) ?? null
    }
    return input.activeTab
  }

  private currentInput(): RendererChatInternalPageBridgeInput {
    if (!this.input) throw new Error('Chat internal-page bridge service is not bound')
    return this.input
  }

  private releaseInstalled(): void {
    for (const entry of this.installed.values()) entry.cleanup()
    this.installed.clear()
  }

  private reconcileAppearanceSurface(surface: ChatBridgeWebContents | null): void {
    if (this.appearanceSurface === surface) return
    this.releaseAppearanceSurface?.()
    this.appearanceSurface = surface
    this.releaseAppearanceSurface = this.runtime.registerAppearanceSurface(surface)
  }

  private releaseLifetime(): void {
    this.releaseInstalled()
    this.releaseAppearanceSurface?.()
    this.releaseAppearanceSurface = null
    this.appearanceSurface = null
    this.unsubscribeReady?.()
    this.unsubscribeReady = null
  }
}
