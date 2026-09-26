import type { BrowserShellAgentAuthStatuses } from '@shared/agent-auth/contracts'

export interface RendererAgentAuthStatusSnapshot {
  statuses: BrowserShellAgentAuthStatuses | null
  hydrated: boolean
  revision: number
}

export interface RendererAgentAuthStatusApi {
  getAgentAuthStatuses: () => Promise<BrowserShellAgentAuthStatuses>
  onAgentAuthChanged: (
    listener: (statuses: BrowserShellAgentAuthStatuses) => void,
  ) => () => void
}

function browserAgentAuthApi(): RendererAgentAuthStatusApi | null {
  if (typeof window === 'undefined') return null
  const api = window.browserShell
  if (
    typeof api?.getAgentAuthStatuses !== 'function' ||
    typeof api.onAgentAuthChanged !== 'function'
  ) return null
  return api
}

/** Renderer-window owner of the main-process agent-auth status feed. */
export class RendererAgentAuthStatusStore {
  private snapshot: RendererAgentAuthStatusSnapshot = {
    statuses: null,
    hydrated: false,
    revision: 0,
  }
  private started = false
  private requestRevision = 0
  private unsubscribeApi: (() => void) | null = null
  private readonly listeners = new Set<() => void>()
  private readonly changeListeners = new Set<(statuses: BrowserShellAgentAuthStatuses) => void>()

  constructor(private readonly api: RendererAgentAuthStatusApi | null = browserAgentAuthApi()) {}

  readonly getSnapshot = (): RendererAgentAuthStatusSnapshot => this.snapshot

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly subscribeChanged = (
    listener: (statuses: BrowserShellAgentAuthStatuses) => void,
  ): (() => void) => {
    this.changeListeners.add(listener)
    return () => this.changeListeners.delete(listener)
  }

  start(): boolean {
    if (this.started || !this.api) return false
    this.started = true
    this.unsubscribeApi = this.api.onAgentAuthChanged((statuses) => {
      this.requestRevision += 1
      this.publish(statuses)
      for (const listener of this.changeListeners) listener(statuses)
    })
    this.refresh()
    return true
  }

  readonly refresh = (): void => {
    if (!this.api) return
    const revision = ++this.requestRevision
    void this.api.getAgentAuthStatuses().then((statuses) => {
      if (revision !== this.requestRevision) return
      this.publish(statuses)
    }).catch(() => {
      if (revision !== this.requestRevision) return
      this.publish(null)
    })
  }

  dispose(): boolean {
    if (!this.started) return false
    this.started = false
    this.requestRevision += 1
    this.unsubscribeApi?.()
    this.unsubscribeApi = null
    return true
  }

  private publish(statuses: BrowserShellAgentAuthStatuses | null): void {
    if (this.snapshot.hydrated && this.snapshot.statuses === statuses) return
    this.snapshot = {
      statuses,
      hydrated: true,
      revision: this.snapshot.revision + 1,
    }
    for (const listener of this.listeners) listener()
  }
}

export const rendererAgentAuthStatusStore = new RendererAgentAuthStatusStore()

export function initializeWindowRendererAgentAuthStatusStore(): void {
  rendererAgentAuthStatusStore.start()
}
