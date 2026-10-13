import {
  RendererPermissionPromptSession,
  type RendererPermissionPromptTarget,
} from './renderer-permission-prompt-session'
import {
  rendererPermissionPromptToolbarService,
  type RendererPermissionPromptToolbarService,
} from './renderer-permission-prompt-toolbar-service'

export interface RendererPermissionPromptServiceTarget {
  cellId: string | null
  tabId: number
  webContents: RendererPermissionPromptTarget
}

interface RendererPermissionPromptServiceEntry {
  cellId: string | null
  owner: object
  session: RendererPermissionPromptSession
  unsubscribe: () => void
  webContents: RendererPermissionPromptTarget
}

export type RendererPermissionPromptSessionFactory = () => RendererPermissionPromptSession

/**
 * Window-lifetime coordinator for Chromium permission prompt streams.
 *
 * The service binds the exact visible native pane WebContents and publishes
 * their pending prompts to the native toolbar projection. It owns no browser
 * permission decisions; each session resolves the original Chromium callback.
 */
export class RendererPermissionPromptService {
  private started = false
  private desiredTargets: RendererPermissionPromptServiceTarget[] = []
  private readonly entries = new Map<number, RendererPermissionPromptServiceEntry>()

  constructor(
    private readonly toolbar: RendererPermissionPromptToolbarService =
      rendererPermissionPromptToolbarService,
    private readonly createSession: RendererPermissionPromptSessionFactory = () => (
      new RendererPermissionPromptSession()
    ),
  ) {}

  start(): void {
    if (this.started) return
    this.started = true
    this.reconcileTargets()
  }

  stop(): void {
    if (!this.started && this.entries.size === 0 && this.desiredTargets.length === 0) return
    this.started = false
    this.desiredTargets = []
    for (const tabId of [...this.entries.keys()]) this.removeEntry(tabId)
  }

  updateTargets(
    targets: readonly (RendererPermissionPromptServiceTarget | null | undefined)[],
  ): void {
    const seen = new Set<number>()
    this.desiredTargets = targets.filter(
      (target): target is RendererPermissionPromptServiceTarget => {
        if (
          !target ||
          !Number.isSafeInteger(target.tabId) ||
          target.tabId <= 0 ||
          target.webContents.isDestroyed ||
          seen.has(target.tabId)
        ) return false
        seen.add(target.tabId)
        return true
      },
    )
    if (this.started) this.reconcileTargets()
  }

  private reconcileTargets(): void {
    const desiredByTabId = new Map(
      this.desiredTargets.map((target) => [target.tabId, target] as const),
    )
    for (const tabId of this.entries.keys()) {
      if (!desiredByTabId.has(tabId)) this.removeEntry(tabId)
    }
    for (const target of desiredByTabId.values()) {
      const existing = this.entries.get(target.tabId)
      if (!existing) {
        this.addEntry(target)
        continue
      }
      const webContentsChanged = existing.webContents !== target.webContents
      const cellChanged = existing.cellId !== target.cellId
      if (cellChanged) existing.cellId = target.cellId
      if (webContentsChanged) {
        existing.webContents = target.webContents
        existing.session.updateTarget(target.webContents)
      }
      if (cellChanged || webContentsChanged) this.publishEntry(target.tabId, existing)
    }
  }

  private addEntry(target: RendererPermissionPromptServiceTarget): void {
    const session = this.createSession()
    const entry: RendererPermissionPromptServiceEntry = {
      cellId: target.cellId,
      owner: {},
      session,
      unsubscribe: () => {},
      webContents: target.webContents,
    }
    entry.unsubscribe = session.subscribe(() => this.publishEntry(target.tabId, entry))
    this.entries.set(target.tabId, entry)
    session.updateTarget(target.webContents)
    session.start()
    this.publishEntry(target.tabId, entry)
  }

  private removeEntry(tabId: number): void {
    const entry = this.entries.get(tabId)
    if (!entry) return
    this.entries.delete(tabId)
    entry.unsubscribe()
    entry.session.stop()
    entry.session.updateTarget(null)
    this.toolbar.release(entry.owner)
  }

  private publishEntry(
    tabId: number,
    entry: RendererPermissionPromptServiceEntry,
  ): void {
    if (this.entries.get(tabId) !== entry) return
    this.toolbar.update(entry.owner, {
      tabId,
      cellId: entry.cellId,
      pending: entry.session.getSnapshot(),
      presentAtAnchor: entry.session.presentAtAnchor,
      cancelPending: entry.session.cancelPending,
    })
  }
}

export const rendererPermissionPromptService = new RendererPermissionPromptService()
