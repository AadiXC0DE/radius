import { acceptNewTabFocusOperation } from '@renderer/features/navigation/lib/new-tab-focus-operation-gate'
import {
  rendererOmniboxFocusedSessionService,
  type RendererOmniboxFocusedSessionService,
} from '@renderer/features/navigation/services/renderer-omnibox-focused-session-service'
import type { NativeBrowserShellTabsSource } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import { recordBenchmarkDuration } from '../lib/benchmark-diagnostics'

interface NewTabAddressBarFocusRequest {
  operationId?: string | null
  targetTabId?: number | null
}

interface RendererNewtabFocusServiceDependencies {
  focusedSession?: Pick<
    RendererOmniboxFocusedSessionService,
    'cancelActive' | 'cancelRequest' | 'requestFocus'
  >
  now?: () => number
  subscribe?: (
    listener: (payload: NewTabAddressBarFocusRequest) => void,
  ) => (() => void) | null | undefined
}

function defaultSubscribe(
  listener: (payload: NewTabAddressBarFocusRequest) => void,
): (() => void) | null | undefined {
  if (typeof window === 'undefined') return null
  return window.browserShell?.onNewTabAddressBarFocusRequested?.(listener)
}

/**
 * Window-lifetime coordinator for new-tab omnibox focus.
 *
 * Main-process native tab creation and renderer-owned tab creation both enter
 * the same durable focus queue. This service owns operation de-duplication and
 * cancellation; React is not part of the request lifetime.
 */
export class RendererNewtabFocusService {
  private owner: object | null = null
  private source: NativeBrowserShellTabsSource | null = null
  private generation = 0
  private requestSequence = 0
  private activationRequestId: number | null = null
  private readonly handledOperationIds = new Set<string>()
  private unsubscribe: (() => void) | null = null
  private readonly focusedSession: Pick<
    RendererOmniboxFocusedSessionService,
    'cancelActive' | 'cancelRequest' | 'requestFocus'
  >
  private readonly now: () => number
  private readonly subscribe: NonNullable<RendererNewtabFocusServiceDependencies['subscribe']>

  constructor(dependencies: RendererNewtabFocusServiceDependencies = {}) {
    this.focusedSession = dependencies.focusedSession ?? rendererOmniboxFocusedSessionService
    this.now = dependencies.now ?? (() => globalThis.performance?.now?.() ?? Date.now())
    this.subscribe = dependencies.subscribe ?? defaultSubscribe
  }

  bind(owner: object, source: NativeBrowserShellTabsSource): void {
    if (this.owner === owner && this.source === source) return
    this.clear()
    this.owner = owner
    this.source = source
    this.generation += 1
    const generation = this.generation
    this.unsubscribe = this.subscribe((payload) => {
      if (!this.isCurrent(owner, generation)) return
      this.accept(
        Number(payload?.targetTabId),
        payload?.operationId,
        'main-native-tab-create',
      )
    }) ?? null
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.clear()
    this.owner = null
    this.source = null
    this.generation += 1
    this.handledOperationIds.clear()
    return true
  }

  schedule(
    targetTabId: number,
    options: { immediate?: boolean; traceId?: string } = {},
  ): boolean {
    if (!this.owner || !this.source || !Number.isInteger(targetTabId) || targetTabId <= 0) {
      return false
    }
    const scheduledAtMs = this.now()
    this.cancelScheduled()
    const requestId = this.requestSequence
    const intent = this.focusedSession.requestFocus(targetTabId)
    this.activationRequestId = intent.requestId
    recordBenchmarkDuration('addressBar.blankTabFocus.intent', scheduledAtMs, {
      activeTabId: this.source.getSnapshot().activeTabId,
      immediateRequested: options.immediate === true,
      intentRequestId: intent.requestId,
      requestId,
      targetTabId,
      traceId: options.traceId,
    })
    return true
  }

  accept(
    targetTabId: number,
    operationId: string | null | undefined,
    traceId: string,
  ): boolean {
    if (
      !Number.isInteger(targetTabId)
      || targetTabId <= 0
      || !acceptNewTabFocusOperation(this.handledOperationIds, operationId)
    ) {
      return false
    }
    return this.schedule(targetTabId, { traceId })
  }

  cancelScheduled(): boolean {
    this.requestSequence += 1
    const activationRequestId = this.activationRequestId
    this.activationRequestId = null
    return activationRequestId === null
      ? false
      : this.focusedSession.cancelRequest(activationRequestId)
  }

  cancelActive(reason: string): boolean {
    this.requestSequence += 1
    this.activationRequestId = null
    return this.focusedSession.cancelActive(reason)
  }

  private isCurrent(owner: object, generation: number): boolean {
    return this.owner === owner && this.generation === generation
  }

  private clear(): void {
    this.unsubscribe?.()
    this.unsubscribe = null
    this.cancelScheduled()
  }
}

export const rendererNewtabFocusService = new RendererNewtabFocusService()
