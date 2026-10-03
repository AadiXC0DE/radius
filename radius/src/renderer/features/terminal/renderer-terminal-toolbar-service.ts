import { isChatPageUrl } from '@shared/chat/chat-url'
import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'

export type RendererTerminalToggleOptions = {
  focusIfOpen?: boolean
}

export interface RendererTerminalToolbarTarget {
  tabId: number
  url: string
  webContents: WebContentsHandle | null
}

export interface RendererTerminalToolbarSnapshot {
  enabled: boolean
  revision: number
  tabId: number | null
  visible: boolean
}

type InternalPageMessageWebContents = WebContentsHandle & {
  internalPages?: {
    postMessage?: (channel: string, payload?: unknown) => void
    send?: (channel: string, payload?: unknown) => void
  }
  sendToInternalPage?: (channel: string, payload?: unknown) => void
}

export interface RendererTerminalToolbarHost {
  dispatchWindowEvent: (name: string, detail: Record<string, unknown>) => void
}

function createWindowRendererTerminalToolbarHost(): RendererTerminalToolbarHost {
  return {
    dispatchWindowEvent: (name, detail) => {
      window.dispatchEvent(new CustomEvent(name, { detail }))
    },
  }
}

function sameTarget(
  left: RendererTerminalToolbarTarget | null,
  right: RendererTerminalToolbarTarget | null,
): boolean {
  return left?.tabId === right?.tabId &&
    left?.url === right?.url &&
    left?.webContents === right?.webContents
}

function buildTogglePayload(
  options: RendererTerminalToggleOptions,
): Record<string, never> | RendererTerminalToggleOptions {
  return options.focusIfOpen === true ? { focusIfOpen: true } : {}
}

function postToggleToInternalPage(
  webContents: WebContentsHandle | null,
  options: RendererTerminalToggleOptions,
): boolean {
  const target = webContents as InternalPageMessageWebContents | null
  const payload = buildTogglePayload(options)
  if (typeof target?.sendToInternalPage === 'function') {
    target.sendToInternalPage('newtab:toggle-terminal', payload)
    return true
  }
  if (typeof target?.internalPages?.postMessage === 'function') {
    target.internalPages.postMessage('newtab:toggle-terminal', payload)
    return true
  }
  if (typeof target?.internalPages?.send === 'function') {
    target.internalPages.send('newtab:toggle-terminal', payload)
    return true
  }
  return false
}

/**
 * Window-lifetime command adapter for the native terminal toolbar action.
 * Terminal dock/session state remains entirely inside the target internal page.
 */
export class RendererTerminalToolbarService {
  private target: RendererTerminalToolbarTarget | null = null
  private snapshot: RendererTerminalToolbarSnapshot = {
    enabled: false,
    revision: 0,
    tabId: null,
    visible: false,
  }
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly host: RendererTerminalToolbarHost =
      createWindowRendererTerminalToolbarHost(),
  ) {}

  readonly getSnapshot = (): RendererTerminalToolbarSnapshot => this.snapshot

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  updateTarget(target: RendererTerminalToolbarTarget | null): boolean {
    const visible = Boolean(target && isChatPageUrl(target.url))
    const enabled = Boolean(visible && target?.webContents && !target.webContents.isDestroyed)
    if (
      sameTarget(this.target, target) &&
      this.snapshot.visible === visible &&
      this.snapshot.enabled === enabled
    ) return false
    this.target = target
    this.snapshot = {
      enabled,
      revision: this.snapshot.revision + 1,
      tabId: visible ? target?.tabId ?? null : null,
      visible,
    }
    for (const listener of this.listeners) listener()
    return true
  }

  releaseTarget(): boolean {
    return this.updateTarget(null)
  }

  toggle(
    tabId: number,
    options: RendererTerminalToggleOptions = {},
  ): boolean {
    const target = this.target
    if (
      !target ||
      !this.snapshot.enabled ||
      this.snapshot.tabId !== tabId ||
      target.tabId !== tabId
    ) return false

    if (!target.webContents || target.webContents.isDestroyed) return false
    if (postToggleToInternalPage(target.webContents, options)) return true
    this.host.dispatchWindowEvent('browser-shell:project-terminal-toggle', {
      browserTabId: target.tabId,
      focusIfOpen: options.focusIfOpen === true,
    })
    return true
  }
}

interface RendererTerminalToolbarRegistryEntry {
  service: RendererTerminalToolbarService
  unsubscribe: () => void
}

/**
 * Window-scoped collection of exact per-pane terminal command adapters.
 *
 * Each worker retains the WebContents identity for one ready pane so moving
 * focus cannot retarget an inactive pane's native terminal control.
 */
export class RendererTerminalToolbarRegistry {
  private activeTabId: number | null = null
  private batching = false
  private pendingPublication = false
  private readonly entries = new Map<number, RendererTerminalToolbarRegistryEntry>()
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly createService: () => RendererTerminalToolbarService = () => (
      new RendererTerminalToolbarService()
    ),
  ) {}

  readonly getSnapshot = (): RendererTerminalToolbarSnapshot => (
    this.activeTabId === null
      ? { enabled: false, revision: 0, tabId: null, visible: false }
      : this.entries.get(this.activeTabId)?.service.getSnapshot() ?? {
          enabled: false,
          revision: 0,
          tabId: null,
          visible: false,
        }
  )

  readonly getSnapshotForTab = (tabId: number): RendererTerminalToolbarSnapshot => (
    this.entries.get(tabId)?.service.getSnapshot() ?? {
      enabled: false,
      revision: 0,
      tabId: null,
      visible: false,
    }
  )

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  updateTarget(target: RendererTerminalToolbarTarget | null): boolean {
    return this.updateTargets(target ? [target] : [], target?.tabId ?? null)
  }

  updateTargets(
    targets: readonly RendererTerminalToolbarTarget[],
    activeTabId: number | null,
  ): boolean {
    const targetsByTabId = new Map<number, RendererTerminalToolbarTarget>()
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

  toggle(tabId: number, options: RendererTerminalToggleOptions = {}): boolean {
    return this.entries.get(tabId)?.service.toggle(tabId, options) ?? false
  }

  private readonly publish = (): void => {
    if (this.batching) {
      this.pendingPublication = true
      return
    }
    for (const listener of this.listeners) listener()
  }
}

export const rendererTerminalToolbarService = new RendererTerminalToolbarRegistry()
