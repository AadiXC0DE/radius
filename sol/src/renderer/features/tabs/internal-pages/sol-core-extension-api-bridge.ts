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
} from '@shared/extensions/sol-core-api-bridge'
import {
  parseSolCoreExtensionSurfaceUrl,
  type SolCoreSurfaceName,
} from '@shared/extensions/sol-core-surface-registry'

import {
  fanOutInternalPageMessage,
  type NewtabHostWebContents,
} from './newtab-host-bridge-helpers'
import {
  CONTENT_VIEW_INTERNAL_PAGE_CHANNEL,
  toInternalPageMessageEnvelope,
} from './internal-page-message-envelope'

const PROJECT_GIT_REQUEST_PATHS = new Set([
  'projectGit.status',
  'projectGit.branchDiff',
  'projectGit.branchDiffEnumerate',
  'projectGit.branchDiffPathSummary',
  'projectGit.branchDiffFile',
  'projectGit.branchDiffFiles',
  'projectGit.turnDiffEnumerate',
  'projectGit.turnDiffFiles',
  'projectGit.openFile',
  'projectGit.watchChanges',
  'projectGit.unwatchChanges',
  'projectGit.checkoutBranch',
  'projectGit.createAndCheckoutBranch',
  'projectGit.commitAndCheckoutBranch',
])

const TERMINAL_REQUEST_PATHS = new Set([
  'terminal.start',
  'terminal.write',
  'terminal.resize',
  'terminal.stop',
  'terminal.stopSession',
  'terminal.list',
])

const SETTINGS_REQUEST_PATHS = new Set([
  'settings.getPreferences',
])

const PROJECT_GIT_SUBSCRIPTION_PATHS = new Set([
  'projectGit.onChanged',
])

const TERMINAL_SUBSCRIPTION_PATHS = new Set([
  'terminal.onData',
  'terminal.onState',
])

const SETTINGS_SUBSCRIPTION_PATHS = new Set([
  'settings.onPreferencesUpdated',
])

const BRIDGE_ATTACH_ATTEMPTS = 40
const BRIDGE_ATTACH_RETRY_MS = 50

export type SolCoreApiPathKind = 'request' | 'subscription'

type SolCoreApiWebContents = NewtabHostWebContents & {
  internalPages?: NonNullable<NewtabHostWebContents['internalPages']>
  observeState?: (listener: (state: { url?: string; ready?: boolean }) => void) => () => void
  addEventListener?: (type: string, listener: EventListener) => void
  removeEventListener?: (type: string, listener: EventListener) => void
}

interface ActiveSolCoreApiSubscription {
  surfaceName: SolCoreSurfaceName
  unsubscribe: () => void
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
  wc: SolCoreApiWebContents,
  response: SolCoreApiResponse,
): void {
  fanOutInternalPageMessage(wc, SOL_CORE_API_RESPONSE_CHANNEL, response)
}

function postSubscriptionEvent(
  wc: SolCoreApiWebContents,
  event: SolCoreApiEvent,
): void {
  fanOutInternalPageMessage(wc, SOL_CORE_API_EVENT_CHANNEL, event)
}

function getActiveSolCoreSurfaceName(wc: SolCoreApiWebContents): SolCoreSurfaceName | null {
  return parseSolCoreExtensionSurfaceUrl(wc.url)?.surfaceName ?? null
}

export function isSolCoreApiPathAllowedForSurface(
  surfaceName: SolCoreSurfaceName,
  path: string,
  kind: SolCoreApiPathKind,
): boolean {
  if (kind === 'request') {
    if (surfaceName === 'chat' && TERMINAL_REQUEST_PATHS.has(path)) {
      return true
    }
    if (surfaceName === 'diffs') {
      return PROJECT_GIT_REQUEST_PATHS.has(path) ||
        SETTINGS_REQUEST_PATHS.has(path) ||
        path === 'projectGit.reportHeightTrace'
    }
    if (surfaceName === 'terminal') {
      return TERMINAL_REQUEST_PATHS.has(path)
    }
    return false
  }

  if (surfaceName === 'diffs') {
    return PROJECT_GIT_SUBSCRIPTION_PATHS.has(path) ||
      SETTINGS_SUBSCRIPTION_PATHS.has(path)
  }
  if (surfaceName === 'terminal') {
    return TERMINAL_SUBSCRIPTION_PATHS.has(path)
  }
  if (surfaceName === 'chat') {
    return TERMINAL_SUBSCRIPTION_PATHS.has(path)
  }
  return false
}

async function invokeBrowserShellPath(path: string, args: unknown[]): Promise<unknown> {
  const browserShell = window.browserShell
  if (PROJECT_GIT_REQUEST_PATHS.has(path)) {
    const method = path.slice('projectGit.'.length) as keyof typeof browserShell.projectGit
    const handler = browserShell.projectGit[method]
    if (typeof handler !== 'function') throw new Error(`projectGit method unavailable: ${method}`)
    return await (handler as (...methodArgs: unknown[]) => unknown)(...args)
  }
  if (TERMINAL_REQUEST_PATHS.has(path)) {
    const method = path.slice('terminal.'.length) as keyof typeof browserShell.terminal
    const handler = browserShell.terminal[method]
    if (typeof handler !== 'function') throw new Error(`terminal method unavailable: ${method}`)
    return await (handler as (...methodArgs: unknown[]) => unknown)(...args)
  }
  if (path === 'settings.getPreferences') {
    return await browserShell.getSettingsPreferences()
  }
  if (path === 'projectGit.reportHeightTrace') {
    window.browserShell.projectGit.reportHeightTrace?.(toRecord(args[0]))
    return null
  }
  throw new Error(`Sol Core API path is not allowed: ${path}`)
}

function subscribeBrowserShellPath(
  path: string,
  args: unknown[],
  emit: (payload: unknown) => void,
): (() => void) | null {
  if (path === 'projectGit.onChanged') {
    return window.browserShell.projectGit.onChanged((payload) => emit(payload))
  }
  if (path === 'terminal.onData') {
    const terminalId = toStringValue(args[0])
    if (!terminalId) throw new Error('terminal.onData requires a terminal id')
    return window.browserShell.terminal.onData(terminalId, (payload) => emit(payload))
  }
  if (path === 'terminal.onState') {
    const terminalId = toStringValue(args[0])
    if (!terminalId) throw new Error('terminal.onState requires a terminal id')
    return window.browserShell.terminal.onState(terminalId, (payload) => emit(payload))
  }
  if (path === 'settings.onPreferencesUpdated') {
    return window.browserShell.onSettingsPreferencesUpdated((preferences) => emit(preferences))
  }
  throw new Error(`Sol Core API subscription is not allowed: ${path}`)
}

function attachSolCoreExtensionApiBridgeHandlers(
  wc: SolCoreApiWebContents,
): (() => void) | null {
  const onMessage = wc.internalPages?.onMessage
  const canObserveRawIpc = typeof wc.addEventListener === 'function' &&
    typeof wc.removeEventListener === 'function'
  if (!onMessage && !canObserveRawIpc) return null

  const subscriptions = new Map<string, ActiveSolCoreApiSubscription>()
  const cleanups: Array<() => void> = []

  const cleanupSubscription = (subscriptionId: string) => {
    subscriptions.get(subscriptionId)?.unsubscribe()
    subscriptions.delete(subscriptionId)
  }

  const handleRequestPayload = (payload: unknown) => {
    const request = toRequest(payload)
    if (!request) return
    const surfaceName = getActiveSolCoreSurfaceName(wc)
    if (!surfaceName || !isSolCoreApiPathAllowedForSurface(surfaceName, request.path, 'request')) {
      postResponse(wc, {
        requestId: request.requestId,
        success: false,
        error: `Sol Core API path is not allowed for this surface: ${request.path}`,
      })
      return
    }
    void invokeBrowserShellPath(request.path, request.args ?? [])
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
    if (!surfaceName || !isSolCoreApiPathAllowedForSurface(surfaceName, request.path, 'subscription')) {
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
      const unsubscribe = subscribeBrowserShellPath(request.path, request.args ?? [], (eventPayload) => {
        if (getActiveSolCoreSurfaceName(wc) !== surfaceName) {
          cleanupSubscription(request.subscriptionId)
          return
        }
        postSubscriptionEvent(wc, {
          subscriptionId: request.subscriptionId,
          payload: eventPayload,
        })
      })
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

async function waitForSolCoreExtensionApiBridge(
  wc: SolCoreApiWebContents,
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
  wc: SolCoreApiWebContents,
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

export function installSolCoreExtensionApiBridge(
  wc: SolCoreApiWebContents,
): () => void {
  let disposed = false
  const timeoutIds = new Set<ReturnType<typeof setTimeout>>()
  let activeCleanup: (() => void) | null = attachSolCoreExtensionApiBridgeHandlers(wc)
  scheduleSolCoreInternalPageInfoRefresh(wc, wc.url, () => disposed, timeoutIds)
  const cleanupStateObserver = wc.observeState?.((state) => {
    scheduleSolCoreInternalPageInfoRefresh(wc, state.url ?? wc.url, () => disposed, timeoutIds)
  }) ?? null

  if (!activeCleanup) {
    void (async () => {
      await waitForSolCoreExtensionApiBridge(wc, () => disposed)
      if (disposed) return
      activeCleanup = attachSolCoreExtensionApiBridgeHandlers(wc)
    })()
  }

  return () => {
    disposed = true
    cleanupStateObserver?.()
    for (const timeoutId of timeoutIds) {
      clearTimeout(timeoutId)
    }
    timeoutIds.clear()
    activeCleanup?.()
  }
}
