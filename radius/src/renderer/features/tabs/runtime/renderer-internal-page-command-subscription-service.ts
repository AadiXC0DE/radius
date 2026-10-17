import { isChatPageUrl } from '@shared/chat/chat-url'
import { recordChatDeliveryDiagnostic } from '@shared/observability/chat-delivery-diagnostics'
import { isNewtabUrl } from '@shared/internal-pages/urls'
import { parseRadiusCoreSurfaceUrl } from '@shared/radius-core-surfaces'
import type { NativeBrowserShellTabsSource } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import {
  recordBenchmarkDuration,
  recordBenchmarkEvent,
} from '../lib/benchmark-diagnostics'
import type { TabManager, WebContentsHandle } from './tab-manager'

const DEFAULT_RETRY_DELAY_MS = 250
const DEFAULT_ACTIVE_SUBSCRIBE_DELAY_MS = 0

export interface RendererInternalPageCommandSubscriptionHandlers {
  subscribe: (options: { signal?: AbortSignal }) => Promise<() => void>
}

export interface RendererInternalPageCommandSubscriptionBinding {
  buildHandlers: (
    webContents: WebContentsHandle,
  ) => RendererInternalPageCommandSubscriptionHandlers
  manager: Pick<
    TabManager,
    'has' | 'list' | 'onTabAdded' | 'onTabRemoved'
  >
  source: NativeBrowserShellTabsSource
}

interface RendererInternalPageCommandSubscriptionServiceOptions {
  activeSubscribeDelayMs?: number
  retryDelayMs?: number
}

function performanceNow(): number {
  return globalThis.performance?.now?.() ?? Date.now()
}

function isSubscriptionSurface(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false
  return isNewtabUrl(rawUrl) || isChatPageUrl(rawUrl) || Boolean(parseRadiusCoreSurfaceUrl(rawUrl))
}

function isBridgeWaitTimeout(error: unknown): boolean {
  return error instanceof Error && /internal-page message bridge wait timed out/.test(error.message)
}

/**
 * Window-lifetime owner of Chromium internal-page command subscriptions.
 *
 * Subscription eligibility follows the authoritative native tab source. The
 * service owns delayed attachment, bridge retries, WebContents removal, and
 * stale async cleanup without relying on a React effect or rendered tab tree.
 */
export class RendererInternalPageCommandSubscriptionService {
  private owner: object | null = null
  private binding: RendererInternalPageCommandSubscriptionBinding | null = null
  private generation = 0
  private readonly pending = new Map<WebContentsHandle, AbortController>()
  private readonly unsubscribers = new Map<WebContentsHandle, () => void>()
  private readonly subscribeTimers = new Map<
    WebContentsHandle,
    ReturnType<typeof setTimeout>
  >()
  private readonly retryTimers = new Set<ReturnType<typeof setTimeout>>()
  private unsubscribeSource: (() => void) | null = null
  private unsubscribeTabAdded: (() => void) | null = null
  private unsubscribeTabRemoved: (() => void) | null = null
  private readonly activeSubscribeDelayMs: number
  private readonly retryDelayMs: number

  constructor(options: RendererInternalPageCommandSubscriptionServiceOptions = {}) {
    this.activeSubscribeDelayMs = options.activeSubscribeDelayMs
      ?? DEFAULT_ACTIVE_SUBSCRIBE_DELAY_MS
    this.retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS
  }

  bind(
    owner: object,
    binding: RendererInternalPageCommandSubscriptionBinding,
  ): void {
    if (
      this.owner === owner
      && this.binding?.manager === binding.manager
      && this.binding.source === binding.source
    ) {
      // Handler factories are configuration, not ownership. Existing handlers
      // resolve current command dependencies through their window service.
      this.binding = binding
      this.ensureSubscriptions(owner, this.generation)
      return
    }

    this.clear()
    this.owner = owner
    this.binding = binding
    this.generation += 1
    const generation = this.generation

    const initialLoopStartedAtMs = performanceNow()
    let initialScheduledCount = 0
    for (const webContents of binding.manager.list()) {
      if (!this.isEligible(owner, generation, webContents)) continue
      initialScheduledCount += 1
      this.scheduleSubscribe(owner, generation, webContents, 'initial')
    }
    recordBenchmarkDuration('newtabCommand.subscribe.initialLoop', initialLoopStartedAtMs, {
      scheduledCount: initialScheduledCount,
      tabCount: binding.manager.list().length,
    })

    this.unsubscribeTabAdded = binding.manager.onTabAdded((webContents) => {
      if (!this.isEligible(owner, generation, webContents)) {
        recordBenchmarkEvent('newtabCommand.subscribe.skippedInactiveAdd', {
          webContentsId: webContents.id,
          webContentsUrl: webContents.url,
        })
        return
      }
      this.scheduleSubscribe(owner, generation, webContents, 'tab-added')
    })
    this.unsubscribeTabRemoved = binding.manager.onTabRemoved((webContents) => {
      this.unsubscribeWebContents(webContents)
    })
    this.unsubscribeSource = binding.source.subscribe(() => {
      this.ensureSubscriptions(owner, generation)
    })
    this.ensureSubscriptions(owner, generation)
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.clear()
    this.owner = null
    this.binding = null
    this.generation += 1
    return true
  }

  private ensureSubscriptions(owner: object, generation: number): void {
    const binding = this.currentBinding(owner, generation)
    if (!binding) return
    for (const webContents of binding.manager.list()) {
      if (!this.isEligible(owner, generation, webContents)) continue
      this.scheduleSubscribe(owner, generation, webContents, 'tab-activated')
    }
  }

  private isEligible(
    owner: object,
    generation: number,
    webContents: WebContentsHandle,
  ): boolean {
    const binding = this.currentBinding(owner, generation)
    if (!binding || !binding.manager.has(webContents)) return false
    const snapshot = binding.source.getSnapshot()
    return snapshot.activeTabId === webContents.id || webContents.highlighted === true
  }

  private scheduleSubscribe(
    owner: object,
    generation: number,
    webContents: WebContentsHandle,
    reason: string,
    delayMs = this.activeSubscribeDelayMs,
  ): void {
    if (
      !this.currentBinding(owner, generation)
      || this.pending.has(webContents)
      || this.unsubscribers.has(webContents)
      || this.subscribeTimers.has(webContents)
    ) {
      return
    }
    recordBenchmarkEvent('newtabCommand.subscribe.scheduled', {
      delayMs,
      reason,
      webContentsId: webContents.id,
      webContentsUrl: webContents.url,
    })
    if (delayMs === 0) {
      this.subscribeWebContents(owner, generation, webContents)
      return
    }
    const timer = setTimeout(() => {
      this.subscribeTimers.delete(webContents)
      if (!this.isEligible(owner, generation, webContents)) {
        recordBenchmarkEvent('newtabCommand.subscribe.skippedInactive', {
          reason,
          webContentsId: webContents.id,
          webContentsUrl: webContents.url,
        })
        return
      }
      this.subscribeWebContents(owner, generation, webContents)
    }, delayMs)
    this.subscribeTimers.set(webContents, timer)
  }

  private subscribeWebContents(
    owner: object,
    generation: number,
    webContents: WebContentsHandle,
  ): void {
    const binding = this.currentBinding(owner, generation)
    if (!binding || this.pending.has(webContents) || this.unsubscribers.has(webContents)) return
    const subscribeStartedAtMs = performanceNow()
    recordBenchmarkEvent('newtabCommand.subscribe.start', {
      webContentsId: webContents.id,
      webContentsUrl: webContents.url,
    })
    const controller = new AbortController()
    this.pending.set(webContents, controller)
    const handlers = binding.buildHandlers(webContents)
    void handlers.subscribe({ signal: controller.signal }).then((unsubscribe) => {
      if (this.pending.get(webContents) === controller) this.pending.delete(webContents)
      const current = this.currentBinding(owner, generation)
      if (
        !current
        || controller.signal.aborted
        || !current.manager.has(webContents)
      ) {
        unsubscribe()
        recordBenchmarkDuration(
          'newtabCommand.subscribe.resolvedButDisposed',
          subscribeStartedAtMs,
          {
            aborted: controller.signal.aborted,
            disposed: !current,
            managerHasWebContents: current?.manager.has(webContents) ?? false,
            webContentsId: webContents.id,
            webContentsUrl: webContents.url,
          },
        )
        return
      }
      this.unsubscribers.set(webContents, unsubscribe)
      recordChatDeliveryDiagnostic('subscription.attached', {
        webContentsId: webContents.id, elapsedMs: performanceNow() - subscribeStartedAtMs,
      })
      recordBenchmarkDuration('newtabCommand.subscribe.resolved', subscribeStartedAtMs, {
        webContentsId: webContents.id,
        webContentsUrl: webContents.url,
      })
    }).catch((error: unknown) => {
      if (this.pending.get(webContents) === controller) this.pending.delete(webContents)
      if (!this.currentBinding(owner, generation) || controller.signal.aborted) return
      const shouldRetry = isSubscriptionSurface(webContents.url)
      if (shouldRetry) recordChatDeliveryDiagnostic('subscription.failed', {
        webContentsId: webContents.id, elapsedMs: performanceNow() - subscribeStartedAtMs,
        retrying: true, reason: isBridgeWaitTimeout(error) ? 'bridge-wait-timeout' : 'exception',
      })
      recordBenchmarkDuration('newtabCommand.subscribe.failed', subscribeStartedAtMs, {
        error: error instanceof Error ? error.message : String(error),
        shouldRetry,
        webContentsId: webContents.id,
        webContentsUrl: webContents.url,
      })
      if (shouldRetry || !isBridgeWaitTimeout(error)) {
        console.warn('[browser-shell] failed to subscribe newtab command handlers', error)
      }
      if (shouldRetry) this.retrySubscribe(owner, generation, webContents)
    })
  }

  private retrySubscribe(
    owner: object,
    generation: number,
    webContents: WebContentsHandle,
  ): void {
    const binding = this.currentBinding(owner, generation)
    if (!binding || !binding.manager.has(webContents)) return
    recordBenchmarkEvent('newtabCommand.subscribe.retryScheduled', {
      delayMs: this.retryDelayMs,
      webContentsId: webContents.id,
      webContentsUrl: webContents.url,
    })
    const retryTimer = setTimeout(() => {
      this.retryTimers.delete(retryTimer)
      this.scheduleSubscribe(owner, generation, webContents, 'retry', 0)
    }, this.retryDelayMs)
    this.retryTimers.add(retryTimer)
  }

  private unsubscribeWebContents(webContents: WebContentsHandle): void {
    const unsubscribeStartedAtMs = performanceNow()
    const timer = this.subscribeTimers.get(webContents)
    const hadScheduledSubscribe = timer !== undefined
    if (this.unsubscribers.has(webContents) || this.pending.has(webContents)) {
      recordChatDeliveryDiagnostic('subscription.released', { webContentsId: webContents.id })
    }
    if (timer !== undefined) {
      clearTimeout(timer)
      this.subscribeTimers.delete(webContents)
    }
    recordBenchmarkEvent('newtabCommand.subscribe.unsubscribe', {
      hadScheduledSubscribe,
      hadPending: this.pending.has(webContents),
      hadSubscriber: this.unsubscribers.has(webContents),
      webContentsId: webContents.id,
      webContentsUrl: webContents.url,
    })
    const abortStartedAtMs = performanceNow()
    this.pending.get(webContents)?.abort()
    this.pending.delete(webContents)
    recordBenchmarkDuration('newtabCommand.subscribe.unsubscribe.abortPending', abortStartedAtMs, {
      webContentsId: webContents.id,
    })
    const cleanupStartedAtMs = performanceNow()
    this.unsubscribers.get(webContents)?.()
    this.unsubscribers.delete(webContents)
    recordBenchmarkDuration('newtabCommand.subscribe.unsubscribe.cleanup', cleanupStartedAtMs, {
      webContentsId: webContents.id,
    })
    recordBenchmarkDuration('newtabCommand.subscribe.unsubscribe.total', unsubscribeStartedAtMs, {
      hadScheduledSubscribe,
      webContentsId: webContents.id,
    })
  }

  private currentBinding(
    owner: object,
    generation: number,
  ): RendererInternalPageCommandSubscriptionBinding | null {
    return this.owner === owner && this.generation === generation
      ? this.binding
      : null
  }

  private clear(): void {
    if (
      this.owner
      || this.pending.size > 0
      || this.retryTimers.size > 0
      || this.subscribeTimers.size > 0
      || this.unsubscribers.size > 0
    ) {
      recordBenchmarkEvent('newtabCommand.subscribe.effectCleanup', {
        pendingCount: this.pending.size,
        retryTimerCount: this.retryTimers.size,
        subscribeTimerCount: this.subscribeTimers.size,
        subscriberCount: this.unsubscribers.size,
      })
    }
    this.unsubscribeSource?.()
    this.unsubscribeTabAdded?.()
    this.unsubscribeTabRemoved?.()
    this.unsubscribeSource = null
    this.unsubscribeTabAdded = null
    this.unsubscribeTabRemoved = null
    for (const controller of this.pending.values()) controller.abort()
    this.pending.clear()
    for (const timer of this.subscribeTimers.values()) clearTimeout(timer)
    this.subscribeTimers.clear()
    for (const timer of this.retryTimers) clearTimeout(timer)
    this.retryTimers.clear()
    for (const unsubscribe of this.unsubscribers.values()) unsubscribe()
    this.unsubscribers.clear()
  }
}

export const rendererInternalPageCommandSubscriptionService =
  new RendererInternalPageCommandSubscriptionService()
