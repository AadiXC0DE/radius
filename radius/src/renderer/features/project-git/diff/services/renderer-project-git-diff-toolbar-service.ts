import { browserShellTabExtrasStore } from '@renderer/features/tabs/state/tab-extras-store'
import { rendererTabContentRuntimeService } from '@renderer/features/tabs/runtime/renderer-tab-content-runtime-service'
import {
  buildRadiusCoreProjectGitDiffPageUrl,
  isNewtabUrl,
} from '@shared/internal-pages/urls'
import { isChatPageUrl } from '@shared/chat/chat-url'

export interface RendererProjectGitDiffToolbarTarget {
  tabId: number
  url: string
}

export interface RendererProjectGitDiffToolbarSnapshot {
  enabled: boolean
  opening: boolean
  revision: number
  tabId: number | null
  visible: boolean
}

const EMPTY_SNAPSHOT: RendererProjectGitDiffToolbarSnapshot = {
  enabled: false,
  opening: false,
  revision: 0,
  tabId: null,
  visible: false,
}

export interface RendererProjectGitDiffToolbarHost {
  getTabExtras: typeof browserShellTabExtrasStore.getExtras
  reportError: (message: string, error: unknown) => void
  splitTabWithUrl: typeof rendererTabContentRuntimeService.splitTabWithUrl
  subscribeTabExtras: typeof browserShellTabExtrasStore.subscribe
  waitForRevisionRetry: () => Promise<void>
}

function createWindowRendererProjectGitDiffToolbarHost(): RendererProjectGitDiffToolbarHost {
  return {
    getTabExtras: browserShellTabExtrasStore.getExtras,
    reportError: (message, error) => console.warn(message, error),
    splitTabWithUrl: rendererTabContentRuntimeService.splitTabWithUrl,
    subscribeTabExtras: browserShellTabExtrasStore.subscribe,
    waitForRevisionRetry: () => new Promise((resolve) => window.setTimeout(resolve, 50)),
  }
}

function normalizedString(value: string | null | undefined): string | null {
  const normalized = value?.trim()
  return normalized ? normalized : null
}

function isRevisionConflict(error: unknown): boolean {
  if (error && typeof error === 'object' && 'code' in error) {
    if ((error as { code?: unknown }).code === 'REVISION_CONFLICT') return true
  }
  return /expected revision is stale|revision.*stale/i.test(String(error))
}

/**
 * Projects project-aware diff availability for AppKit and routes the native
 * action through the existing Electron-backed split transaction.
 */
export class RendererProjectGitDiffToolbarService {
  private target: RendererProjectGitDiffToolbarTarget | null = null
  private projectPath: string | null = null
  private projectLabel: string | null = null
  private generation = 0
  private snapshot: RendererProjectGitDiffToolbarSnapshot = {
    enabled: false,
    opening: false,
    revision: 0,
    tabId: null,
    visible: false,
  }
  private readonly listeners = new Set<() => void>()
  private readonly unsubscribeTabExtras: () => void

  constructor(
    private readonly host: RendererProjectGitDiffToolbarHost =
      createWindowRendererProjectGitDiffToolbarHost(),
  ) {
    this.unsubscribeTabExtras = host.subscribeTabExtras(this.refresh)
  }

  readonly getSnapshot = (): RendererProjectGitDiffToolbarSnapshot => this.snapshot

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  updateTarget(target: RendererProjectGitDiffToolbarTarget | null): boolean {
    if (this.target?.tabId === target?.tabId && this.target?.url === target?.url) {
      return this.refresh()
    }
    this.target = target
    this.generation += 1
    return this.refresh(true)
  }

  releaseTarget(): boolean {
    return this.updateTarget(null)
  }

  dispose(): void {
    this.unsubscribeTabExtras()
    this.listeners.clear()
  }

  async open(tabId: number): Promise<boolean> {
    const target = this.target
    const projectPath = this.projectPath
    if (
      !target ||
      target.tabId !== tabId ||
      this.snapshot.tabId !== tabId ||
      !this.snapshot.enabled ||
      !projectPath
    ) return false

    const generation = this.generation
    this.publish({ enabled: false, opening: true })
    try {
      const url = buildRadiusCoreProjectGitDiffPageUrl({
        projectPath,
        projectLabel: this.projectLabel,
      })
      let lastError: unknown = null
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          const openedTabId = await this.host.splitTabWithUrl(
            url,
            'right',
            { anchorTabId: tabId },
          )
          return openedTabId !== null
        } catch (error) {
          lastError = error
          if (!isRevisionConflict(error) || attempt === 2) break
          await this.host.waitForRevisionRetry()
          if (
            this.generation !== generation ||
            this.target?.tabId !== tabId ||
            this.projectPath !== projectPath
          ) return false
        }
      }
      this.host.reportError('[browser-shell] failed to open project diff split', lastError)
      return false
    } catch (error) {
      this.host.reportError('[browser-shell] failed to open project diff split', error)
      return false
    } finally {
      if (this.generation === generation) {
        this.publish({ enabled: this.snapshot.visible, opening: false })
      }
    }
  }

  private readonly refresh = (force = false): boolean => {
    const target = this.target
    const extras = target ? this.host.getTabExtras(target.tabId) : undefined
    const projectPath = normalizedString(extras?.projectPath)
    const projectLabel = normalizedString(extras?.projectLabel)
    const projectChanged = this.projectPath !== projectPath || this.projectLabel !== projectLabel
    if (projectChanged) this.generation += 1
    const eligibleUrl = Boolean(
      target && (isChatPageUrl(target.url) || isNewtabUrl(target.url)),
    )
    const visible = Boolean(eligibleUrl && projectPath)
    const opening = force || projectChanged ? false : this.snapshot.opening
    const enabled = visible && !opening
    if (
      !force &&
      this.projectPath === projectPath &&
      this.projectLabel === projectLabel &&
      this.snapshot.tabId === (visible ? target?.tabId ?? null : null) &&
      this.snapshot.visible === visible &&
      this.snapshot.enabled === enabled
    ) return false

    this.projectPath = projectPath
    this.projectLabel = projectLabel
    this.publish({
      enabled,
      opening,
      tabId: visible ? target?.tabId ?? null : null,
      visible,
    })
    return true
  }

  private publish(
    patch: Partial<Omit<RendererProjectGitDiffToolbarSnapshot, 'revision'>>,
  ): void {
    this.snapshot = {
      ...this.snapshot,
      ...patch,
      revision: this.snapshot.revision + 1,
    }
    for (const listener of this.listeners) listener()
  }
}

interface RendererProjectGitDiffToolbarRegistryEntry {
  service: RendererProjectGitDiffToolbarService
  unsubscribe: () => void
}

/**
 * Window-scoped collection of exact per-pane project Diff command adapters.
 *
 * Each worker retains one tab's project binding while focus moves elsewhere,
 * so a native inactive-pane action cannot be retargeted accidentally.
 */
export class RendererProjectGitDiffToolbarRegistry {
  private activeTabId: number | null = null
  private batching = false
  private pendingPublication = false
  private readonly entries = new Map<number, RendererProjectGitDiffToolbarRegistryEntry>()
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly createService: () => RendererProjectGitDiffToolbarService = () => (
      new RendererProjectGitDiffToolbarService()
    ),
  ) {}

  readonly getSnapshot = (): RendererProjectGitDiffToolbarSnapshot => (
    this.activeTabId === null
      ? EMPTY_SNAPSHOT
      : this.entries.get(this.activeTabId)?.service.getSnapshot() ?? EMPTY_SNAPSHOT
  )

  readonly getSnapshotForTab = (tabId: number): RendererProjectGitDiffToolbarSnapshot => (
    this.entries.get(tabId)?.service.getSnapshot() ?? EMPTY_SNAPSHOT
  )

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  updateTarget(target: RendererProjectGitDiffToolbarTarget | null): boolean {
    return this.updateTargets(target ? [target] : [], target?.tabId ?? null)
  }

  updateTargets(
    targets: readonly RendererProjectGitDiffToolbarTarget[],
    activeTabId: number | null,
  ): boolean {
    const targetsByTabId = new Map<number, RendererProjectGitDiffToolbarTarget>()
    for (const target of targets) targetsByTabId.set(target.tabId, target)

    let changed = false
    this.batching = true
    try {
      for (const [tabId, entry] of this.entries) {
        if (targetsByTabId.has(tabId)) continue
        entry.unsubscribe()
        entry.service.dispose()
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

  async open(tabId: number): Promise<boolean> {
    return await this.entries.get(tabId)?.service.open(tabId) ?? false
  }

  private readonly publish = (): void => {
    if (this.batching) {
      this.pendingPublication = true
      return
    }
    for (const listener of this.listeners) listener()
  }
}

export const rendererProjectGitDiffToolbarService =
  new RendererProjectGitDiffToolbarRegistry()
