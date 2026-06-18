import {
  SOL_CORE_API_EVENT_CHANNEL,
  SOL_CORE_API_REQUEST_CHANNEL,
  SOL_CORE_API_RESPONSE_CHANNEL,
  SOL_CORE_API_SUBSCRIBE_CHANNEL,
  SOL_CORE_API_UNSUBSCRIBE_CHANNEL,
  type SolCoreApiEvent,
  type SolCoreApiRequest,
  type SolCoreApiResponse,
  type SolCoreApiSubscriptionRequest,
  type SolCoreApiUnsubscribeRequest,
} from '@shared/sol-core-surfaces/api-bridge'
import {
  parseSolCoreExtensionSurfaceUrl,
  type SolCoreSurfaceName,
} from '@shared/sol-core-surfaces'

import { parseChatPageUrl } from '@shared/chat/chat-url'

import { isSolCoreHostApiPathAllowedForSurface } from './host-api-capabilities'
import {
  invokeSolCoreBrowserShellPath,
  subscribeSolCoreBrowserShellPath,
  type SolCoreSurfaceScope,
} from './host-api-dispatch'
import {
  fanOutInternalPageMessage,
  type NewtabHostWebContents,
} from '@renderer/features/tabs/internal-pages/newtab-host-bridge-helpers'
import {
  CONTENT_VIEW_INTERNAL_PAGE_CHANNEL,
  toInternalPageMessageEnvelope,
} from '@renderer/features/tabs/internal-pages/internal-page-message-envelope'

const BRIDGE_ATTACH_ATTEMPTS = 40
const BRIDGE_ATTACH_RETRY_MS = 50

export type { SolCoreHostApiPathKind } from './host-api-capabilities'
export { isSolCoreHostApiPathAllowedForSurface } from './host-api-capabilities'

type SolCoreSurfaceHostApiWebContents = NewtabHostWebContents & {
  internalPages?: NonNullable<NewtabHostWebContents['internalPages']>
  observeState?: (listener: (state: { url?: string; ready?: boolean }) => void) => () => void
  addEventListener?: (type: string, listener: EventListener) => void
  removeEventListener?: (type: string, listener: EventListener) => void
}

interface ActiveSolCoreHostApiSubscription {
  surfaceName: SolCoreSurfaceName
  unsubscribe: () => void
}

const surfaceScopeOverrides = new WeakMap<object, SolCoreSurfaceScope>()

export function setSolCoreSurfaceChatConversationScope(
  wc: object,
  chatConversationId: string | null | undefined,
): void {
  const id = chatConversationId?.trim() || null
  const existing = surfaceScopeOverrides.get(wc)
  surfaceScopeOverrides.set(wc, {
    ...existing,
    chatConversationId: id,
  })
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function toRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function toStringValue(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function toArgs(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function toRequest(payload: unknown): SolCoreApiRequest | null {
  const record = toRecord(payload)
  const requestId = toStringValue(record.requestId)
  const path = toStringValue(record.path)
  if (!requestId || !path) return null
  return {
    requestId,
    path,
    args: toArgs(record.args),
  }
}

function toSubscriptionRequest(payload: unknown): SolCoreApiSubscriptionRequest | null {
  const record = toRecord(payload)
  const subscriptionId = toStringValue(record.subscriptionId)
  const path = toStringValue(record.path)
  if (!subscriptionId || !path) return null
  return {
    subscriptionId,
    path,
    args: toArgs(record.args),
  }
}

function toUnsubscribeRequest(payload: unknown): SolCoreApiUnsubscribeRequest | null {
  const record = toRecord(payload)
  const subscriptionId = toStringValue(record.subscriptionId)
  return subscriptionId ? { subscriptionId } : null
}

function postResponse(
  wc: SolCoreSurfaceHostApiWebContents,
  response: SolCoreApiResponse,
): void {
  fanOutInternalPageMessage(wc, SOL_CORE_API_RESPONSE_CHANNEL, response)
}

function postSubscriptionEvent(
  wc: SolCoreSurfaceHostApiWebContents,
  event: SolCoreApiEvent,
): void {
  fanOutInternalPageMessage(wc, SOL_CORE_API_EVENT_CHANNEL, event)
}

function getActiveSolCoreSurfaceName(wc: SolCoreSurfaceHostApiWebContents): SolCoreSurfaceName | null {
  return parseSolCoreExtensionSurfaceUrl(wc.url)?.surfaceName ?? null
}

/**
 * The host-authoritative scope for a surface, read from its live URL. This is
 * what binds chat requests to the conversation the surface is actually
 * rendering — main trusts this, not the surface's request payload.
 */
function getSolCoreSurfaceScope(wc: SolCoreSurfaceHostApiWebContents): SolCoreSurfaceScope {
  return {
    chatConversationId: parseChatPageUrl(wc.url) ?? surfaceScopeOverrides.get(wc)?.chatConversationId ?? null,
  }
}

function attachSolCoreSurfaceHostApiBridgeHandlers(
  wc: SolCoreSurfaceHostApiWebContents,
): (() => void) | null {
  const onMessage = wc.internalPages?.onMessage
  const canObserveRawIpc = typeof wc.addEventListener === 'function' &&
    typeof wc.removeEventListener === 'function'
  if (!onMessage && !canObserveRawIpc) return null

  const subscriptions = new Map<string, ActiveSolCoreHostApiSubscription>()
  const cleanups: Array<() => void> = []

  const cleanupSubscription = (subscriptionId: string) => {
    subscriptions.get(subscriptionId)?.unsubscribe()
    subscriptions.delete(subscriptionId)
  }

  const handleRequestPayload = (payload: unknown) => {
    const request = toRequest(payload)
    if (!request) return
    const surfaceName = getActiveSolCoreSurfaceName(wc)
    if (!surfaceName || !isSolCoreHostApiPathAllowedForSurface(surfaceName, request.path, 'request')) {
      postResponse(wc, {
        requestId: request.requestId,
        success: false,
        error: `Sol Core API path is not allowed for this surface: ${request.path}`,
      })
      return
    }
    void invokeSolCoreBrowserShellPath(request.path, request.args ?? [], getSolCoreSurfaceScope(wc))
      .then((result) => {
        if (getActiveSolCoreSurfaceName(wc) !== surfaceName) return
        postResponse(wc, {
          requestId: request.requestId,
          success: true,
          result,
        })
      })
      .catch((error) => {
        if (getActiveSolCoreSurfaceName(wc) !== surfaceName) return
        postResponse(wc, {
          requestId: request.requestId,
          success: false,
          error: errorMessage(error),
        })
      })
  }

  const handleSubscribePayload = (payload: unknown) => {
    const request = toSubscriptionRequest(payload)
    if (!request) return
    cleanupSubscription(request.subscriptionId)
    const surfaceName = getActiveSolCoreSurfaceName(wc)
    if (!surfaceName || !isSolCoreHostApiPathAllowedForSurface(surfaceName, request.path, 'subscription')) {
      postSubscriptionEvent(wc, {
        subscriptionId: request.subscriptionId,
        payload: {
          success: false,
          error: `Sol Core API subscription is not allowed for this surface: ${request.path}`,
        },
      })
      return
    }
    try {
      const unsubscribe = subscribeSolCoreBrowserShellPath(
        request.path,
        request.args ?? [],
        (eventPayload) => {
          if (getActiveSolCoreSurfaceName(wc) !== surfaceName) {
            cleanupSubscription(request.subscriptionId)
            return
          }
          postSubscriptionEvent(wc, {
            subscriptionId: request.subscriptionId,
            payload: eventPayload,
          })
        },
        getSolCoreSurfaceScope(wc),
      )
      if (unsubscribe) subscriptions.set(request.subscriptionId, { surfaceName, unsubscribe })
    } catch (error) {
      postSubscriptionEvent(wc, {
        subscriptionId: request.subscriptionId,
        payload: {
          success: false,
          error: errorMessage(error),
        },
      })
    }
  }

  const handleUnsubscribePayload = (payload: unknown) => {
    const request = toUnsubscribeRequest(payload)
    if (!request) return
    cleanupSubscription(request.subscriptionId)
  }

  if (canObserveRawIpc && wc.addEventListener && wc.removeEventListener) {
    const onRawIpcMessage = ((event: Event) => {
      const rawEvent = event as Event & { channel?: unknown; args?: unknown }
      if (rawEvent.channel !== CONTENT_VIEW_INTERNAL_PAGE_CHANNEL) return
      const envelope = toInternalPageMessageEnvelope(rawEvent.args)
      if (!envelope) return
      if (envelope.channel === SOL_CORE_API_REQUEST_CHANNEL) {
        handleRequestPayload(envelope.args)
      } else if (envelope.channel === SOL_CORE_API_SUBSCRIBE_CHANNEL) {
        handleSubscribePayload(envelope.args)
      } else if (envelope.channel === SOL_CORE_API_UNSUBSCRIBE_CHANNEL) {
        handleUnsubscribePayload(envelope.args)
      }
    }) as EventListener
    wc.addEventListener('ipc-message', onRawIpcMessage)
    cleanups.push(() => wc.removeEventListener?.('ipc-message', onRawIpcMessage))
  } else if (onMessage) {
    const onRequest = onMessage(SOL_CORE_API_REQUEST_CHANNEL, handleRequestPayload)
    if (onRequest) cleanups.push(onRequest)

    const onSubscribe = onMessage(SOL_CORE_API_SUBSCRIBE_CHANNEL, handleSubscribePayload)
    if (onSubscribe) cleanups.push(onSubscribe)

    const onUnsubscribe = onMessage(SOL_CORE_API_UNSUBSCRIBE_CHANNEL, handleUnsubscribePayload)
    if (onUnsubscribe) cleanups.push(onUnsubscribe)
  }

  return () => {
    for (const subscription of subscriptions.values()) {
      subscription.unsubscribe()
    }
    subscriptions.clear()
    for (const cleanup of cleanups) {
      cleanup()
    }
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForSolCoreSurfaceHostApiBridge(
  wc: SolCoreSurfaceHostApiWebContents,
  isDisposed: () => boolean,
): Promise<boolean> {
  for (let attempt = 0; attempt < BRIDGE_ATTACH_ATTEMPTS; attempt += 1) {
    if (isDisposed()) return false
    if (wc.internalPages?.onMessage) return true

    try {
      await wc.internalPages?.refreshInfo?.()
    } catch {
      // Non-internal pages and older Electron builds can skip this path.
    }
    if (isDisposed()) return false

    try {
      await wc.internalPages?.whenReady?.()
    } catch {
      // Fall through and retry; the bridge can appear after navigation commits.
    }
    if (wc.internalPages?.onMessage) return true

    await delay(BRIDGE_ATTACH_RETRY_MS)
  }

  return Boolean(wc.internalPages?.onMessage)
}

function scheduleSolCoreInternalPageInfoRefresh(
  wc: SolCoreSurfaceHostApiWebContents,
  rawUrl: string | undefined,
  isDisposed: () => boolean,
  timeoutIds: Set<ReturnType<typeof setTimeout>>,
): void {
  if (!rawUrl || !parseSolCoreExtensionSurfaceUrl(rawUrl)) return

  const refresh = () => {
    if (isDisposed()) return
    void wc.internalPages?.refreshInfo?.().catch(() => {})
  }

  refresh()
  for (const delayMs of [50, 250, 1000]) {
    const timeoutId = setTimeout(() => {
      timeoutIds.delete(timeoutId)
      refresh()
    }, delayMs)
    timeoutIds.add(timeoutId)
  }
}

export function installSolCoreSurfaceHostApiBridge(
  wc: SolCoreSurfaceHostApiWebContents,
): () => void {
  let disposed = false
  const timeoutIds = new Set<ReturnType<typeof setTimeout>>()
  let activeCleanup: (() => void) | null = attachSolCoreSurfaceHostApiBridgeHandlers(wc)
  scheduleSolCoreInternalPageInfoRefresh(wc, wc.url, () => disposed, timeoutIds)
  const cleanupStateObserver = wc.observeState?.((state) => {
    scheduleSolCoreInternalPageInfoRefresh(wc, state.url ?? wc.url, () => disposed, timeoutIds)
  }) ?? null

  if (!activeCleanup) {
    void (async () => {
      await waitForSolCoreSurfaceHostApiBridge(wc, () => disposed)
      if (disposed) return
      activeCleanup = attachSolCoreSurfaceHostApiBridgeHandlers(wc)
    })()
  }

  return () => {
    disposed = true
    surfaceScopeOverrides.delete(wc)
    cleanupStateObserver?.()
    for (const timeoutId of timeoutIds) {
      clearTimeout(timeoutId)
    }
    timeoutIds.clear()
    activeCleanup?.()
  }
}
