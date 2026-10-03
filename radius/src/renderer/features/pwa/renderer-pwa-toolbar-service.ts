import type { PwaServiceWorkerCapability } from '@shared/pwa/contracts'
import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'

export interface RendererInstalledWebAppRecord {
  appId: string
  backgroundColor?: string
  manifestId?: string
  name?: string
  scope?: string
  startUrl?: string
  themeColor?: string
}

export interface RendererPwaInstallabilityResult {
  installable?: boolean
  manifest?: Partial<RendererInstalledWebAppRecord>
  reason?: string
  serviceWorker?: PwaServiceWorkerCapability
}

type PwaCapableWebContents = WebContentsHandle & {
  addEventListener?: (type: string, listener: (event: Event) => void) => void
  removeEventListener?: (type: string, listener: (event: Event) => void) => void
  pwa?: {
    getInstallability?: () => Promise<RendererPwaInstallabilityResult>
    install?: () => Promise<RendererInstalledWebAppRecord>
    startListening?: () => void
    stopListening?: () => void
  }
  pwaGetInstallability?: () => Promise<RendererPwaInstallabilityResult>
  pwaInstallCurrentPage?: () => Promise<RendererInstalledWebAppRecord>
}

interface RendererPwaBridge {
  getInstallability: () => Promise<RendererPwaInstallabilityResult>
  installCurrentPage: () => Promise<RendererInstalledWebAppRecord>
  startListening?: () => void
  stopListening?: () => void
}

export interface RendererPwaToolbarTarget {
  loading: boolean
  privateBrowsing: boolean
  tabId: number
  url: string
  webContents: WebContentsHandle | null
}

export interface RendererPwaToolbarSnapshot {
  appName: string
  checking: boolean
  enabled: boolean
  installing: boolean
  revision: number
  tabId: number | null
  visible: boolean
}

export interface RendererPwaToolbarHost {
  confirmInstall: typeof window.browserShell.confirmInstallPwa
  openAppWindow: typeof window.browserShell.openPwaAppWindow
  reportError: (message: string, error: unknown) => void
  wait: (milliseconds: number) => Promise<void>
}

const EMPTY_SNAPSHOT: RendererPwaToolbarSnapshot = Object.freeze({
  appName: 'app',
  checking: false,
  enabled: false,
  installing: false,
  revision: 0,
  tabId: null,
  visible: false,
})

const INSTALLABILITY_RETRY_INTERVAL_MS = 250
const INSTALLABILITY_RETRY_LIMIT = 40
const TRANSIENT_INSTALLABILITY_REASONS = new Set([
  '',
  'guest-not-initialized',
  'installable-manager-unavailable',
  'missing-icon',
  'missing-service-worker',
  'no-valid-manifest',
  'not-installable',
])

function shouldRetryInstallability(result: RendererPwaInstallabilityResult): boolean {
  if (result.installable) return false
  return TRANSIENT_INSTALLABILITY_REASONS.has(result.reason?.trim() ?? '')
}

function createWindowRendererPwaToolbarHost(): RendererPwaToolbarHost {
  return {
    confirmInstall: (request) => window.browserShell.confirmInstallPwa(request),
    openAppWindow: (request) => window.browserShell.openPwaAppWindow(request),
    reportError: (message, error) => console.warn(message, error),
    wait: (milliseconds) => new Promise((resolve) => globalThis.setTimeout(resolve, milliseconds)),
  }
}

function isHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

function appName(result: RendererPwaInstallabilityResult | null): string {
  const name = result?.manifest?.name?.trim()
  return name || 'app'
}

function appWindowRequest(app: RendererInstalledWebAppRecord, fallbackUrl: string) {
  return {
    appId: app.appId,
    backgroundColor: app.backgroundColor,
    manifestId: app.manifestId,
    name: app.name,
    scope: app.scope,
    themeColor: app.themeColor,
    url: app.startUrl || fallbackUrl,
  }
}

function pwaBridge(webContents: WebContentsHandle | null): RendererPwaBridge | null {
  const target = webContents as PwaCapableWebContents | null
  const getInstallability = target?.pwaGetInstallability
    ? target.pwaGetInstallability.bind(target)
    : target?.pwa?.getInstallability?.bind(target.pwa)
  const installCurrentPage = target?.pwaInstallCurrentPage
    ? target.pwaInstallCurrentPage.bind(target)
    : target?.pwa?.install?.bind(target.pwa)
  if (!getInstallability || !installCurrentPage) return null
  return {
    getInstallability,
    installCurrentPage,
    startListening: target?.pwa?.startListening?.bind(target.pwa),
    stopListening: target?.pwa?.stopListening?.bind(target.pwa),
  }
}

function sameTarget(
  left: RendererPwaToolbarTarget | null,
  right: RendererPwaToolbarTarget | null,
): boolean {
  return left?.loading === right?.loading &&
    left?.privateBrowsing === right?.privateBrowsing &&
    left?.tabId === right?.tabId &&
    left?.url === right?.url &&
    left?.webContents === right?.webContents
}

export class RendererPwaToolbarService {
  private target: RendererPwaToolbarTarget | null = null
  private installability: RendererPwaInstallabilityResult | null = null
  private generation = 0
  private detachTargetListener: (() => void) | null = null
  private readonly listeners = new Set<() => void>()
  private snapshot: RendererPwaToolbarSnapshot = EMPTY_SNAPSHOT

  constructor(
    private readonly host: RendererPwaToolbarHost = createWindowRendererPwaToolbarHost(),
  ) {}

  readonly getSnapshot = (): RendererPwaToolbarSnapshot => this.snapshot

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  updateTarget(target: RendererPwaToolbarTarget | null): boolean {
    const normalizedTarget = target ? { ...target, url: target.url.trim() } : null
    if (sameTarget(this.target, normalizedTarget)) return false
    this.detachTargetListener?.()
    this.detachTargetListener = null
    this.target = normalizedTarget
    this.installability = null
    const generation = ++this.generation
    const bridge = pwaBridge(normalizedTarget?.webContents ?? null)
    const eligible = Boolean(
      normalizedTarget &&
      !normalizedTarget.loading &&
      !normalizedTarget.privateBrowsing &&
      isHttpUrl(normalizedTarget.url) &&
      normalizedTarget.webContents &&
      !normalizedTarget.webContents.isDestroyed &&
      bridge,
    )
    this.publish({
      appName: 'app',
      checking: eligible,
      enabled: false,
      installing: false,
      tabId: null,
      visible: false,
    })
    if (eligible && normalizedTarget && bridge) {
      this.attachTargetListener(normalizedTarget, bridge)
      void this.refresh(normalizedTarget, bridge, generation)
    }
    return true
  }

  releaseTarget(): boolean {
    return this.updateTarget(null)
  }

  async install(tabId: number): Promise<boolean> {
    const target = this.target
    const installability = this.installability
    const bridge = pwaBridge(target?.webContents ?? null)
    if (
      !target ||
      target.tabId !== tabId ||
      this.snapshot.tabId !== tabId ||
      !this.snapshot.enabled ||
      !installability?.installable ||
      !bridge
    ) return false

    const generation = this.generation
    this.publish({ enabled: false, installing: true })
    try {
      const manifest = installability.manifest ?? {}
      const decision = await this.host.confirmInstall({
        manifestId: manifest.manifestId,
        name: manifest.name,
        scope: manifest.scope,
        serviceWorker: installability.serviceWorker,
        startUrl: manifest.startUrl,
        url: manifest.startUrl || target.url,
      })
      if (!this.isCurrent(target, generation)) return false
      if (!decision.install) return true

      const revalidated = await bridge.getInstallability()
      if (!this.isCurrent(target, generation)) return false
      if (
        !revalidated.installable ||
        this.installabilityIdentity(revalidated) !== this.installabilityIdentity(installability)
      ) return false

      const installed = await bridge.installCurrentPage()
      if (!this.isCurrent(target, generation)) return true
      this.installability = null
      this.publish({
        appName: 'app',
        checking: false,
        enabled: false,
        installing: false,
        tabId: null,
        visible: false,
      })
      if (decision.openAfterInstall) {
        await this.host.openAppWindow(
          appWindowRequest(installed, manifest.startUrl || target.url),
        )
      }
      return true
    } catch (error) {
      this.host.reportError('[browser-shell] native PWA install failed', error)
      return false
    } finally {
      if (this.isCurrent(target, generation) && this.snapshot.installing) {
        this.publish({ enabled: this.snapshot.visible, installing: false })
      }
    }
  }

  private async refresh(
    target: RendererPwaToolbarTarget,
    bridge: RendererPwaBridge,
    generation: number,
  ): Promise<void> {
    try {
      let installability = await bridge.getInstallability()
      for (
        let retry = 0;
        shouldRetryInstallability(installability) &&
          retry < INSTALLABILITY_RETRY_LIMIT;
        retry += 1
      ) {
        await this.host.wait(INSTALLABILITY_RETRY_INTERVAL_MS)
        if (!this.isCurrent(target, generation)) return
        installability = await bridge.getInstallability()
      }
      if (!this.isCurrent(target, generation)) return
      this.installability = installability?.installable ? installability : null
      const visible = Boolean(this.installability)
      this.publish({
        appName: appName(this.installability),
        checking: false,
        enabled: visible,
        tabId: visible ? target.tabId : null,
        visible,
      })
    } catch (error) {
      if (!this.isCurrent(target, generation)) return
      this.host.reportError('[browser-shell] PWA installability check failed', error)
      this.installability = null
      this.publish({ checking: false })
    }
  }

  private isCurrent(target: RendererPwaToolbarTarget, generation: number): boolean {
    return generation === this.generation && sameTarget(this.target, target)
  }

  private installabilityIdentity(result: RendererPwaInstallabilityResult): string {
    return [result.manifest?.manifestId ?? '', result.manifest?.startUrl ?? ''].join('\u0000')
  }

  private attachTargetListener(
    target: RendererPwaToolbarTarget,
    bridge: RendererPwaBridge,
  ): void {
    const webContents = target.webContents as PwaCapableWebContents | null
    if (!webContents?.addEventListener || !webContents.removeEventListener) return
    const refresh = () => {
      if (!sameTarget(this.target, target)) return
      this.installability = null
      const generation = ++this.generation
      this.publish({
        appName: 'app',
        checking: true,
        enabled: false,
        installing: false,
        tabId: null,
        visible: false,
      })
      void this.refresh(target, bridge, generation)
    }
    bridge.startListening?.()
    webContents.addEventListener('pwa-installed-web-apps-changed', refresh)
    webContents.addEventListener('dom-ready', refresh)
    webContents.addEventListener('did-finish-load', refresh)
    this.detachTargetListener = () => {
      webContents.removeEventListener?.('pwa-installed-web-apps-changed', refresh)
      webContents.removeEventListener?.('dom-ready', refresh)
      webContents.removeEventListener?.('did-finish-load', refresh)
      bridge.stopListening?.()
    }
  }

  private publish(
    patch: Partial<Omit<RendererPwaToolbarSnapshot, 'revision'>>,
  ): void {
    this.snapshot = {
      ...this.snapshot,
      ...patch,
      revision: this.snapshot.revision + 1,
    }
    for (const listener of this.listeners) listener()
  }
}

interface RendererPwaToolbarRegistryEntry {
  service: RendererPwaToolbarService
  unsubscribe: () => void
}

/**
 * Window-scoped collection of independent PWA projections.
 *
 * Each ready split pane keeps its own generation-fenced Chromium target while
 * the registry exposes the focused target through the legacy `getSnapshot`
 * shape. Installation remains globally single-flight because the confirmation
 * dialog is window-modal even though installability is pane-local.
 */
export class RendererPwaToolbarRegistry {
  private activeTabId: number | null = null
  private batching = false
  private installingTabId: number | null = null
  private pendingPublication = false
  private readonly entries = new Map<number, RendererPwaToolbarRegistryEntry>()
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly createService: () => RendererPwaToolbarService = () => (
      new RendererPwaToolbarService()
    ),
  ) {}

  readonly getSnapshot = (): RendererPwaToolbarSnapshot => (
    this.activeTabId === null
      ? EMPTY_SNAPSHOT
      : this.entries.get(this.activeTabId)?.service.getSnapshot() ?? EMPTY_SNAPSHOT
  )

  readonly getSnapshotForTab = (tabId: number): RendererPwaToolbarSnapshot => (
    this.entries.get(tabId)?.service.getSnapshot() ?? EMPTY_SNAPSHOT
  )

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  updateTarget(target: RendererPwaToolbarTarget | null): boolean {
    return this.updateTargets(target ? [target] : [], target?.tabId ?? null)
  }

  updateTargets(
    targets: readonly RendererPwaToolbarTarget[],
    activeTabId: number | null,
  ): boolean {
    const targetsByTabId = new Map<number, RendererPwaToolbarTarget>()
    for (const target of targets) targetsByTabId.set(target.tabId, target)

    let changed = false
    this.batching = true
    try {
      for (const [tabId, entry] of this.entries) {
        if (targetsByTabId.has(tabId)) continue
        entry.unsubscribe()
        entry.service.releaseTarget()
        this.entries.delete(tabId)
        changed = true
      }

      for (const target of targetsByTabId.values()) {
        let entry = this.entries.get(target.tabId)
        if (!entry) {
          const service = this.createService()
          entry = {
            service,
            unsubscribe: service.subscribe(this.publish),
          }
          this.entries.set(target.tabId, entry)
          changed = true
        }
        changed = entry.service.updateTarget(target) || changed
      }

      const nextActiveTabId = activeTabId !== null && targetsByTabId.has(activeTabId)
        ? activeTabId
        : null
      if (this.activeTabId !== nextActiveTabId) {
        this.activeTabId = nextActiveTabId
        changed = true
      }
    } finally {
      this.batching = false
    }
    if (changed || this.pendingPublication) {
      this.pendingPublication = false
      this.publish()
    }
    return changed
  }

  releaseTarget(): boolean {
    return this.updateTargets([], null)
  }

  async install(tabId: number): Promise<boolean> {
    if (this.installingTabId !== null) return false
    const service = this.entries.get(tabId)?.service
    if (!service) return false
    this.installingTabId = tabId
    try {
      return await service.install(tabId)
    } finally {
      if (this.installingTabId === tabId) this.installingTabId = null
    }
  }

  private readonly publish = (): void => {
    if (this.batching) {
      this.pendingPublication = true
      return
    }
    for (const listener of this.listeners) listener()
  }
}

export const rendererPwaToolbarService = new RendererPwaToolbarRegistry()
