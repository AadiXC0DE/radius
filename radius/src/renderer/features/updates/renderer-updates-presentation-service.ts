import type { BrowserShellUpdateActionResult, BrowserShellUpdateState } from '@shared/updates/contracts'
import { isDevUpdateButtonPreview, resolveBrowserUpdatePresentation } from '@shared/updates/presentation'

export interface RendererUpdatesApi {
  getState: () => Promise<BrowserShellUpdateState>
  onState: (listener: (state: BrowserShellUpdateState) => void) => () => void
  download: () => Promise<BrowserShellUpdateActionResult>
  install: () => Promise<BrowserShellUpdateActionResult>
}

/** Window-lifetime updater projection, independent of the legacy React chrome. */
export class RendererUpdatesPresentationService {
  private readonly owners = new Set<object>()
  private readonly listeners = new Set<() => void>()
  private state: BrowserShellUpdateState | null = null
  private snapshot = resolveBrowserUpdatePresentation(null)
  private actionPending = false
  private generation = 0
  private stateRevision = 0
  private unsubscribe: (() => void) | null = null

  constructor(private readonly api: RendererUpdatesApi | null) {}

  readonly getSnapshot = () => this.snapshot
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  retain(owner: object): void {
    if (this.owners.has(owner)) return
    this.owners.add(owner)
    if (this.owners.size !== 1 || !this.api) return
    const generation = ++this.generation
    const revision = this.stateRevision
    this.unsubscribe = this.api.onState((state) => {
      if (generation === this.generation) this.observe(state)
    })
    void this.api.getState().then((state) => {
      // A queued initial read must not overwrite a newer menu-toggle broadcast.
      if (generation === this.generation && revision === this.stateRevision) this.observe(state)
    }).catch((error) => {
      if (generation === this.generation) console.error('[updates] Failed to read update state', error)
    })
  }

  release(owner: object): void {
    if (!this.owners.delete(owner) || this.owners.size > 0) return
    this.generation += 1
    this.unsubscribe?.()
    this.unsubscribe = null
    this.state = null
    this.actionPending = false
    this.publish()
  }

  readonly runUpdate = async (): Promise<boolean> => {
    const state = this.state
    if (!this.api || !state || !this.snapshot.visible || this.snapshot.busy || !this.owners.size) return false
    // The forced dev affordance must never download, install, or restart.
    if (isDevUpdateButtonPreview(state)) return true
    const generation = this.generation
    const revision = this.stateRevision
    this.actionPending = true
    this.publish()
    try {
      const result = await (state.canInstall || state.status === 'downloaded' || state.status === 'ready-to-install'
        ? this.api.install() : this.api.download())
      if (generation !== this.generation) return false
      if (revision === this.stateRevision) this.observe(result.state)
      if (!result.ok) throw new Error(result.error || 'The update action failed. Please try again.')
      return true
    } finally {
      if (generation === this.generation) {
        this.actionPending = false
        this.publish()
      }
    }
  }

  private observe(state: BrowserShellUpdateState): void {
    this.state = state
    this.stateRevision += 1
    this.publish()
  }

  private publish(): void {
    const next = resolveBrowserUpdatePresentation(this.state, this.actionPending)
    if (next.visible === this.snapshot.visible && next.busy === this.snapshot.busy
      && next.label === this.snapshot.label && next.tooltip === this.snapshot.tooltip) return
    this.snapshot = next
    for (const listener of this.listeners) listener()
  }
}

export const rendererUpdatesPresentationService = new RendererUpdatesPresentationService(
  typeof window === 'undefined' ? null : window.browserShell.updates,
)
