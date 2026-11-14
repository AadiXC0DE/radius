import type { NativeBrowserShellTabsSource } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import type { OpenUrlInTabRequest } from '@shared/tabs/open-url-in-tab'

type PendingOpenUrlSource = Pick<NativeBrowserShellTabsSource, 'getSnapshot' | 'subscribe'>

export interface RendererPendingOpenUrlHost {
  available: () => boolean
  subscribe: (listener: (request: OpenUrlInTabRequest) => void) => () => void
}

/** Owns main-to-renderer open-tab queuing independently of React readiness. */
export class RendererPendingOpenUrlService {
  private owner: object | null = null
  private source: PendingOpenUrlSource | null = null
  private unsubscribeSource: (() => void) | null = null
  private unsubscribeHost: (() => void) | null = null
  private pending: OpenUrlInTabRequest[] = []

  constructor(
    private readonly host: RendererPendingOpenUrlHost = {
      available: () => typeof window !== 'undefined'
        && typeof window.browserShell?.onOpenUrlInTab === 'function',
      subscribe: (listener) => window.browserShell.onOpenUrlInTab(listener),
    },
  ) {}

  bind(owner: object, source: PendingOpenUrlSource): void {
    if (this.owner !== owner || this.source !== source) this.stop()
    this.owner = owner
    this.source = source
    if (!this.host.available()) return
    if (!this.unsubscribeSource) this.unsubscribeSource = source.subscribe(this.flush)
    if (!this.unsubscribeHost) this.unsubscribeHost = this.host.subscribe(this.handleRequest)
    this.flush()
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.stop()
    return true
  }

  private readonly handleRequest = (request: OpenUrlInTabRequest): void => {
    if (!request?.url) return
    this.pending.push(request)
    this.flush()
  }

  private readonly flush = (): void => {
    const snapshot = this.source?.getSnapshot()
    if (!snapshot?.ready || this.pending.length === 0) return
    const pending = this.pending
    this.pending = []
    for (const request of pending) {
      void snapshot.addTab(request.url, request.active !== false)
    }
  }

  private stop(): void {
    this.unsubscribeSource?.()
    this.unsubscribeHost?.()
    this.unsubscribeSource = null
    this.unsubscribeHost = null
    this.owner = null
    this.source = null
    // The preload already handed these intents to this renderer. Rebinding
    // its tab runtime is not cancellation; keep them until a ready owner can
    // accept them. Renderer destruction naturally releases the whole service.
  }
}

export const rendererPendingOpenUrlService = new RendererPendingOpenUrlService()
