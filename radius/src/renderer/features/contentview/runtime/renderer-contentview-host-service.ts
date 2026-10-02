import {
  recordBenchmarkDuration,
  recordBenchmarkEvent,
} from '@renderer/features/tabs/lib/benchmark-diagnostics'

export interface RendererContentViewHostIdentity {
  hostId: string
  webContentsId: number
}

export interface RendererContentViewHostBinding {
  bindDelayMs?: number
  webContents: ElectronWebContents
  debug?: (event: string, detail: Record<string, unknown>) => void
  onBindError?: (error: unknown) => void
  onBound?: (element: ContentViewElement, webContents: ElectronWebContents) => void
  onBoundReady?: (element: ContentViewElement, webContents: ElectronWebContents) => void
}

interface RendererContentViewHostRecord {
  binding: RendererContentViewHostRequest | null
  element: ContentViewElement
  generation: number
  mountGeneration: number
  onBindError?: (error: unknown) => void
  owner: object
  resizeObserver?: { disconnect: () => void }
}

interface RendererContentViewPaneEvents {
  observe: (element: ContentViewElement, listener: () => void) => { disconnect: () => void }
  notify: (event: { webContentsId: number; width: number; height: number }) => void
}

function browserPaneEvents(): RendererContentViewPaneEvents | undefined {
  if (typeof window === 'undefined' || typeof ResizeObserver === 'undefined') return undefined
  const api = window.browserShell?.browserHarnessPane
  if (!api) return undefined
  return {
    observe: (element, listener) => {
      const observer = new ResizeObserver(listener)
      observer.observe(element)
      return observer
    },
    notify: (event) => api.notifyResized(event),
  }
}

interface RendererContentViewHostRequest {
  bindAttempted: boolean
  binding: RendererContentViewHostBinding
  generation: number
  identity: RendererContentViewHostIdentity
  timer: ReturnType<typeof globalThis.setTimeout> | null
}

function performanceNow(): number {
  return globalThis.performance?.now?.() ?? Date.now()
}

function rectForDebug(element: Element): {
  x: number
  y: number
  width: number
  height: number
} {
  const rect = element.getBoundingClientRect()
  return {
    x: Math.round(rect.left),
    y: Math.round(rect.top),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  }
}

function boundWebContentsId(element: ContentViewElement): number | null {
  const candidate = element.getBoundWebContentsId?.()
    ?? element.webContents?.id
    ?? null
  return typeof candidate === 'number' && Number.isFinite(candidate)
    ? candidate
    : null
}

/**
 * Renderer-window compatibility host for native Chromium surfaces.
 *
 * React may mount the custom element for now, but this service owns native
 * attachment, replacement, delayed-bind cancellation, teardown, and imperative
 * focus. Host and owner identity fence every mutation so stale component
 * cleanup cannot detach a successor surface.
 */
export class RendererContentViewHostService {
  private readonly hosts = new Map<string, RendererContentViewHostRecord>()

  constructor(private readonly paneEvents = browserPaneEvents()) {}

  mount(
    hostId: string,
    owner: object,
    element: ContentViewElement,
    options: { onBindError?: (error: unknown) => void } = {},
  ): () => boolean {
    const existing = this.hosts.get(hostId)
    if (existing && (existing.owner !== owner || existing.element !== element)) {
      this.teardownHost(hostId, existing, 'host-replacement')
    }

    const current = this.hosts.get(hostId)
    let mountGeneration: number
    if (current) {
      current.onBindError = options.onBindError
      mountGeneration = ++current.mountGeneration
    } else {
      const host: RendererContentViewHostRecord = {
        binding: null,
        element,
        generation: 0,
        mountGeneration: 1,
        onBindError: options.onBindError,
        owner,
      }
      this.hosts.set(hostId, host)
      mountGeneration = 1
      host.resizeObserver = this.paneEvents?.observe(element, () => {
        const request = host.binding
        if (!request || !this.isCurrent(hostId, host, request)) return
        if (boundWebContentsId(element) !== request.identity.webContentsId) return
        const rect = element.getBoundingClientRect()
        this.paneEvents?.notify({
          webContentsId: request.identity.webContentsId,
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        })
      })
    }

    try {
      element.setFirstMouseBehavior?.('focus-and-forward')
    } catch (error) {
      options.onBindError?.(error)
    }

    return () => this.releaseHost(hostId, owner, element, mountGeneration)
  }

  bind(
    identity: RendererContentViewHostIdentity,
    owner: object,
    binding: RendererContentViewHostBinding,
  ): () => boolean {
    const host = this.hosts.get(identity.hostId)
    if (!host || host.owner !== owner || binding.webContents.id !== identity.webContentsId) {
      return () => false
    }

    this.cancelBinding(identity.hostId, host, host.binding)
    const request: RendererContentViewHostRequest = {
      bindAttempted: false,
      binding,
      generation: ++host.generation,
      identity,
      timer: null,
    }
    host.binding = request

    const bindDelayMs = Number.isFinite(binding.bindDelayMs)
      ? Math.max(0, Math.min(1000, Math.trunc(binding.bindDelayMs ?? 0)))
      : 0
    if (bindDelayMs > 0) {
      recordBenchmarkEvent('contentViewport.bind.deferred', {
        bindDelayMs,
        hostId: identity.hostId,
        webContentsId: identity.webContentsId,
      })
      request.timer = globalThis.setTimeout(() => {
        request.timer = null
        this.performBind(identity.hostId, host, request)
      }, bindDelayMs)
    } else {
      this.performBind(identity.hostId, host, request)
    }

    return () => this.releaseBinding(identity.hostId, owner, request.generation)
  }

  getElement(hostId: string, owner: object): ContentViewElement | null {
    const host = this.hosts.get(hostId)
    return host?.owner === owner ? host.element : null
  }

  focus(hostId: string, owner: object, expectedWebContentsId: number): boolean {
    const element = this.getExactElement(hostId, owner, expectedWebContentsId)
    return element && typeof element.focusGuest === 'function'
      ? element.focusGuest()
      : false
  }

  isBoundTo(hostId: string, owner: object, webContentsId: number): boolean {
    return Boolean(this.getExactElement(hostId, owner, webContentsId))
  }

  syncViewportRect(hostId: string, owner: object, expectedWebContentsId: number): boolean {
    const element = this.getExactElement(hostId, owner, expectedWebContentsId)
    return element && typeof element.syncViewportRect === 'function'
      ? element.syncViewportRect()
      : false
  }

  syncMountedViewportRects(): number {
    let synced = 0
    for (const host of this.hosts.values()) {
      const request = host.binding
      if (!request || !this.isCurrent(request.identity.hostId, host, request)) continue
      if (boundWebContentsId(host.element) !== request.identity.webContentsId) continue
      if (host.element.syncViewportRect?.() === true) synced += 1
    }
    return synced
  }

  private releaseHost(
    hostId: string,
    owner: object,
    element: ContentViewElement,
    mountGeneration: number,
  ): boolean {
    const host = this.hosts.get(hostId)
    if (
      !host ||
      host.owner !== owner ||
      host.element !== element ||
      host.mountGeneration !== mountGeneration
    ) return false
    return this.teardownHost(hostId, host, 'element-teardown')
  }

  private getExactElement(
    hostId: string,
    owner: object,
    expectedWebContentsId: number,
  ): ContentViewElement | null {
    const element = this.getElement(hostId, owner)
    return element && boundWebContentsId(element) === expectedWebContentsId
      ? element
      : null
  }

  private performBind(
    hostId: string,
    host: RendererContentViewHostRecord,
    request: RendererContentViewHostRequest,
  ): void {
    if (!this.isCurrent(hostId, host, request)) return
    const { binding, identity } = request
    const { webContents } = binding
    if (webContents.isDestroyed) {
      binding.debug?.('bind:skip', {
        cancelled: false,
        hasElement: true,
        hostId,
        isDestroyed: true,
        webContentsId: identity.webContentsId,
      })
      return
    }

    const element = host.element
    const currentBoundWebContentsId = boundWebContentsId(element)
    binding.debug?.('bind:start', {
      currentBoundWebContentsId,
      hostId,
      rect: rectForDebug(element),
      webContentsId: identity.webContentsId,
      webContentsUrl: webContents.url ?? null,
    })
    recordBenchmarkEvent('contentViewport.bind.start', {
      currentBoundWebContentsId,
      hostId,
      rect: rectForDebug(element),
      webContentsId: identity.webContentsId,
      webContentsUrl: webContents.url ?? null,
    })

    if (currentBoundWebContentsId === identity.webContentsId) {
      binding.onBound?.(element, webContents)
      binding.onBoundReady?.(element, webContents)
      recordBenchmarkEvent('contentViewport.bind.sameNativeIdentitySkipped', {
        hostId,
        webContentsId: identity.webContentsId,
      })
      return
    }

    request.bindAttempted = true
    const startedAtMs = performanceNow()
    try {
      const result = element.bindWebContents(webContents)
      const elapsedMs = performanceNow() - startedAtMs
      recordBenchmarkDuration('contentViewport.bindWebContents', startedAtMs, {
        hostId,
        webContentsId: identity.webContentsId,
        webContentsUrl: webContents.url ?? null,
      })
      binding.debug?.('bind:returned', {
        boundWebContentsId: boundWebContentsId(element),
        elapsedMs: Math.round(elapsedMs * 100) / 100,
        hasPromise: Boolean(result && typeof result.then === 'function'),
        hostId,
        webContentsId: identity.webContentsId,
      })
      recordBenchmarkEvent('contentViewport.bind.returned', {
        boundWebContentsId: boundWebContentsId(element),
        elapsedMs,
        hasPromise: Boolean(result && typeof result.then === 'function'),
        hostId,
        webContentsId: identity.webContentsId,
      })

      if (!this.isCurrent(hostId, host, request) || webContents.isDestroyed) {
        binding.debug?.('bind:cancelled-after-return', {
          cancelled: !this.isCurrent(hostId, host, request),
          hostId,
          isDestroyed: webContents.isDestroyed,
          webContentsId: identity.webContentsId,
        })
        recordBenchmarkEvent('contentViewport.bind.cancelledAfterReturn', {
          cancelled: !this.isCurrent(hostId, host, request),
          hostId,
          isDestroyed: webContents.isDestroyed,
          webContentsId: identity.webContentsId,
        })
        if (boundWebContentsId(element) === identity.webContentsId) {
          this.unbindElement(
            hostId,
            element,
            binding.onBindError ?? host.onBindError,
            binding.debug,
            'cancelled-bind',
          )
        }
        return
      }

      binding.onBound?.(element, webContents)
      binding.debug?.('bind:on-bound-callback', {
        boundWebContentsId: boundWebContentsId(element),
        hostId,
        rect: rectForDebug(element),
        webContentsId: identity.webContentsId,
      })
      recordBenchmarkEvent('contentViewport.bind.onBoundCallback', {
        boundWebContentsId: boundWebContentsId(element),
        hostId,
        rect: rectForDebug(element),
        webContentsId: identity.webContentsId,
      })

      if (result && typeof result.then === 'function') {
        void result.then(
          () => {
            if (!this.isCurrent(hostId, host, request) || webContents.isDestroyed) return
            const readyElapsedMs = performanceNow() - startedAtMs
            binding.debug?.('bind:diagnostic-ack', {
              elapsedMs: Math.round(readyElapsedMs * 100) / 100,
              hostId,
              webContentsId: identity.webContentsId,
            })
            recordBenchmarkEvent('contentViewport.bindWebContents.diagnosticAck', {
              elapsedMs: readyElapsedMs,
              hostId,
              webContentsId: identity.webContentsId,
            })
            binding.onBoundReady?.(element, webContents)
          },
          (error) => {
            if (!this.isCurrent(hostId, host, request)) return
            binding.debug?.('bind:promise-error', {
              cancelled: false,
              error: error instanceof Error ? error.message : String(error),
              hostId,
              webContentsId: identity.webContentsId,
            })
            recordBenchmarkEvent('contentViewport.bind.promiseError', {
              cancelled: false,
              error: error instanceof Error ? error.message : String(error),
              hostId,
              webContentsId: identity.webContentsId,
            })
            binding.onBindError?.(error)
          },
        )
      } else {
        binding.onBoundReady?.(element, webContents)
      }
    } catch (error) {
      binding.debug?.('bind:throw', {
        error: error instanceof Error ? error.message : String(error),
        hostId,
        webContentsId: identity.webContentsId,
      })
      binding.onBindError?.(error)
    }
  }

  private releaseBinding(hostId: string, owner: object, generation: number): boolean {
    const host = this.hosts.get(hostId)
    const request = host?.binding ?? null
    if (!host || host.owner !== owner || !request || request.generation !== generation) {
      return false
    }
    this.cancelBinding(hostId, host, request)
    return true
  }

  private cancelBinding(
    hostId: string,
    host: RendererContentViewHostRecord,
    request: RendererContentViewHostRequest | null,
  ): void {
    if (!request || host.binding !== request) return
    host.binding = null
    if (request.timer !== null) {
      globalThis.clearTimeout(request.timer)
      request.timer = null
      recordBenchmarkEvent('contentViewport.bind.cancelledBeforeStart', {
        bindDelayMs: request.binding.bindDelayMs ?? 0,
        hostId,
        webContentsId: request.identity.webContentsId,
      })
    }
    request.binding.debug?.('bind:cleanup-retain-for-rebind', {
      bindAttempted: request.bindAttempted,
      boundWebContentsId: boundWebContentsId(host.element),
      hostId,
      rect: rectForDebug(host.element),
      webContentsId: request.identity.webContentsId,
    })
  }

  private teardownHost(
    hostId: string,
    host: RendererContentViewHostRecord,
    reason: 'element-teardown' | 'host-replacement',
  ): boolean {
    if (this.hosts.get(hostId) !== host) return false
    const debug = host.binding?.binding.debug
    this.cancelBinding(hostId, host, host.binding)
    host.resizeObserver?.disconnect()
    this.hosts.delete(hostId)
    this.unbindElement(hostId, host.element, host.onBindError, debug, reason)
    return true
  }

  private unbindElement(
    hostId: string,
    element: ContentViewElement,
    onBindError: ((error: unknown) => void) | undefined,
    debug: RendererContentViewHostBinding['debug'],
    reason: 'cancelled-bind' | 'element-teardown' | 'host-replacement',
  ): void {
    const webContentsId = boundWebContentsId(element)
    if (webContentsId === null) return
    const startedAtMs = performanceNow()
    debug?.(`unbind:${reason}:start`, {
      hostId,
      rect: rectForDebug(element),
      webContentsId,
    })
    try {
      const result = element.unbindWebContents()
      recordBenchmarkDuration('contentViewport.unbindWebContents', startedAtMs, {
        hostId,
        reason,
        webContentsId,
      })
      debug?.('unbind:returned', {
        elapsedMs: Math.round((performanceNow() - startedAtMs) * 100) / 100,
        hasPromise: Boolean(result && typeof result.then === 'function'),
        hostId,
        reason,
        webContentsId,
      })
      if (result && typeof result.then === 'function') {
        void result.catch((error) => {
          debug?.('unbind:error', {
            error: error instanceof Error ? error.message : String(error),
            hostId,
            reason,
            webContentsId,
          })
          onBindError?.(error)
        })
      }
    } catch (error) {
      debug?.('unbind:throw', {
        error: error instanceof Error ? error.message : String(error),
        hostId,
        reason,
        webContentsId,
      })
      onBindError?.(error)
    }
  }

  private isCurrent(
    hostId: string,
    host: RendererContentViewHostRecord,
    request: RendererContentViewHostRequest,
  ): boolean {
    return this.hosts.get(hostId) === host && host.binding === request
  }
}

export const rendererContentViewHostService = new RendererContentViewHostService()
