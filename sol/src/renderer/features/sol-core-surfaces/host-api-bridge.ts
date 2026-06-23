import {
  SOL_CORE_API_EVENT_CHANNEL,
  SOL_CORE_API_REQUEST_CHANNEL,
  SOL_CORE_API_READY_CHANNEL,
  SOL_CORE_API_READY_REQUEST_CHANNEL,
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
  readSolCoreSurfaceInstanceFromMetadata,
  SOL_CORE_SURFACE_PATHS,
  type SolCoreSurfaceName,
} from '@shared/sol-core-surfaces'
import { getCoronaSurfaceCapabilitySnapshot } from '@shared/sol-core-surfaces/capabilities'
import { resolveInternalPageAlias } from '@shared/internal-pages/urls'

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
const PROJECT_GIT_DIFF_DEBUG_ENABLED =
  import.meta.env?.VITE_INSPECTOR_PROJECT_GIT_TRACE === '1' ||
  import.meta.env?.VITE_INSPECTOR_PROJECT_GIT_DIFF_DEBUG === '1'

export type { SolCoreHostApiPathKind } from './host-api-capabilities'
export { isSolCoreHostApiPathAllowedForSurface } from './host-api-capabilities'

type SolCoreSurfaceHostApiWebContents = NewtabHostWebContents & {
  id?: number
  metadata?: unknown
  internalPages?: NonNullable<NewtabHostWebContents['internalPages']>
  observeState?: (listener: (state: { url?: string; ready?: boolean }) => void) => () => void
  addEventListener?: (type: string, listener: EventListener) => void
  removeEventListener?: (type: string, listener: EventListener) => void
  platformApis?: {
    install?: (options: ElectronContentViewPlatformApiInstallOptions) => () => void
  }
}

interface ActiveSolCoreHostApiSubscription {
  surfaceName: SolCoreSurfaceName
  unsubscribe: () => void
}

interface SolCoreHostApiBridgeAttachment {
  cleanup: () => void
  hasPageMessageBridge: boolean
}

type ElectronContentViewPlatformApiContext = SolCoreSurfaceScope & {
  namespace: string
  apiVersion: number
  hostReady: boolean
  webContentsId: number
  surfaceName: SolCoreSurfaceName | null
  href: string | null
  page: Record<string, unknown> | null
  authorizationSource?: SolCoreSurfaceAuthorizationSource | null
}

interface ElectronContentViewPlatformApiInstallOptions {
  namespace?: string
  apiVersion?: number
  channels?: Partial<{
    request: string
    response: string
    subscribe: string
    unsubscribe: string
    event: string
    readyRequest: string
    ready: string
  }>
  resolveContext?: (input: {
    webContents: SolCoreSurfaceHostApiWebContents
    page: Record<string, unknown> | null
  }) => ElectronContentViewPlatformApiContext | null | Promise<ElectronContentViewPlatformApiContext | null>
  getCapabilities?: (context: ElectronContentViewPlatformApiContext) => unknown
  isAllowed?: (
    path: string,
    kind: 'request' | 'subscription',
    context: ElectronContentViewPlatformApiContext,
    capabilities: unknown
  ) => boolean
  invoke?: (
    path: string,
    args: unknown[],
    context: ElectronContentViewPlatformApiContext
  ) => unknown | Promise<unknown>
  subscribe?: (
    path: string,
    args: unknown[],
    emit: (payload: unknown) => void,
    context: ElectronContentViewPlatformApiContext
  ) => (() => void) | null | void
  isContextCurrent?: (
    context: ElectronContentViewPlatformApiContext,
    page: Record<string, unknown> | null
  ) => boolean
  classifyError?: (error: unknown) => string | null | undefined
}

type SolCoreSurfaceAuthorizationSource = 'host-instance' | 'page-info' | 'url'

interface SolCoreSurfaceAuthorization {
  surfaceName: SolCoreSurfaceName
  source: SolCoreSurfaceAuthorizationSource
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

function isProjectGitPath(path: string): boolean {
  return path.startsWith('projectGit.')
}

function summarizeSolCoreApiValue(value: unknown): Record<string, unknown> {
  const record = toRecord(value)
  return {
    kind: value === null ? 'null' : typeof value,
    projectPath: typeof record.projectPath === 'string' ? record.projectPath : null,
    mode: typeof record.mode === 'string' ? record.mode : null,
    baseBranch: typeof record.baseBranch === 'string' ? record.baseBranch : null,
    turnId: typeof record.turnId === 'string' ? record.turnId : null,
    path: typeof record.path === 'string' ? record.path : null,
    success: typeof record.success === 'boolean' ? record.success : null,
    isGitRepository: typeof record.isGitRepository === 'boolean' ? record.isGitRepository : null,
    currentBranch: typeof record.currentBranch === 'string' ? record.currentBranch : null,
    fileCount: Array.isArray(record.files) ? record.files.length : null,
    error: typeof record.error === 'string' ? record.error : null,
    keys: Object.keys(record).slice(0, 12),
  }
}

function logDiffDebug(event: string, detail: Record<string, unknown> = {}): void {
  if (!PROJECT_GIT_DIFF_DEBUG_ENABLED) return
  console.info('[project-git:diff-debug]', event, detail)
  void window.browserShell?.debugLog?.({
    runId: 'project-git-diff-restore-v2',
    hypothesisId: 'diffs-restore-host-api',
    location: event,
    message: event,
    data: detail,
  }).catch(() => undefined)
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

function postHostApiReady(wc: SolCoreSurfaceHostApiWebContents): void {
  fanOutInternalPageMessage(wc, SOL_CORE_API_READY_CHANNEL, { ready: true })
}

function getSolCoreSurfaceNameForUrl(rawUrl: string | undefined): SolCoreSurfaceName | null {
  if (!rawUrl) return null

  const directSurfaceName = parseSolCoreExtensionSurfaceUrl(rawUrl)?.surfaceName
  if (directSurfaceName) return directSurfaceName

  const resolvedUrl = resolveInternalPageAlias(rawUrl)
  if (resolvedUrl === rawUrl) return null

  return parseSolCoreExtensionSurfaceUrl(resolvedUrl)?.surfaceName ?? null
}

function getActiveSolCoreSurfaceName(wc: SolCoreSurfaceHostApiWebContents): SolCoreSurfaceName | null {
  return getSolCoreSurfaceNameForUrl(wc.url)
}

function isRestoreTransitionUrl(rawUrl: string | undefined): boolean {
  const value = rawUrl?.trim()
  return !value || value === 'about:blank'
}

function getHostOwnedSolCoreSurfaceName(wc: SolCoreSurfaceHostApiWebContents): SolCoreSurfaceName | null {
  const instance = readSolCoreSurfaceInstanceFromMetadata(wc.metadata)
  if (!instance) return null

  const activeSurfaceName = getActiveSolCoreSurfaceName(wc)
  if (activeSurfaceName) {
    return activeSurfaceName === instance.surfaceName ? instance.surfaceName : null
  }

  return isRestoreTransitionUrl(wc.url) ? instance.surfaceName : null
}

function normalizeSurfacePath(path: string): string {
  return `/${path.trim().replace(/^\/+/u, '')}`
}

function getSolCoreSurfaceNameForPageInfo(pageInfo: Record<string, unknown> | undefined): SolCoreSurfaceName | null {
  if (!pageInfo) return null

  const urlSurfaceName = getSolCoreSurfaceNameForUrl(toStringValue(pageInfo.url))
  if (urlSurfaceName) return urlSurfaceName

  const pagePath = normalizeSurfacePath(toStringValue(pageInfo.pattern) || toStringValue(pageInfo.path))
  if (pagePath === '/') return null
  for (const [surfaceName, surfacePath] of Object.entries(SOL_CORE_SURFACE_PATHS)) {
    if (pagePath === normalizeSurfacePath(surfacePath)) {
      return surfaceName as SolCoreSurfaceName
    }
  }

  return null
}

function getRequestSurfaceAuthorization(
  wc: SolCoreSurfaceHostApiWebContents,
  pageInfo?: Record<string, unknown>,
): SolCoreSurfaceAuthorization | null {
  const urlSurfaceName = getActiveSolCoreSurfaceName(wc)
  if (urlSurfaceName) {
    return { surfaceName: urlSurfaceName, source: 'url' }
  }

  const metadataSurfaceName = getHostOwnedSolCoreSurfaceName(wc)
  if (metadataSurfaceName) {
    return { surfaceName: metadataSurfaceName, source: 'host-instance' }
  }

  const pageSurfaceName = getSolCoreSurfaceNameForPageInfo(pageInfo)
  if (pageSurfaceName) {
    return { surfaceName: pageSurfaceName, source: 'page-info' }
  }

  return null
}

/**
 * The host-authoritative scope for a surface, read from its live URL. This is
 * what binds chat requests to the conversation the surface is actually
 * rendering — main trusts this, not the surface's request payload.
 */
function getSolCoreSurfaceScope(
  wc: SolCoreSurfaceHostApiWebContents,
  surfaceName?: SolCoreSurfaceName | null,
): SolCoreSurfaceScope {
  return {
    chatConversationId: parseChatPageUrl(wc.url) ?? surfaceScopeOverrides.get(wc)?.chatConversationId ?? null,
    surfaceName: surfaceName ?? getActiveSolCoreSurfaceName(wc),
    href: wc.url ?? null,
  }
}

function isAuthorizedSubscriptionSurfaceCurrent(
  wc: SolCoreSurfaceHostApiWebContents,
  surfaceName: SolCoreSurfaceName,
  authorizationSource: SolCoreSurfaceAuthorizationSource,
): boolean {
  if (authorizationSource === 'page-info') return true
  if (authorizationSource === 'host-instance') {
    const hostOwnedSurfaceName = getHostOwnedSolCoreSurfaceName(wc)
    if (hostOwnedSurfaceName) return hostOwnedSurfaceName === surfaceName
    const activeSurfaceName = getActiveSolCoreSurfaceName(wc)
    return !activeSurfaceName || activeSurfaceName === surfaceName
  }

  const activeSurfaceName = getActiveSolCoreSurfaceName(wc)
  if (activeSurfaceName) return activeSurfaceName === surfaceName

  const hostOwnedSurfaceName = getHostOwnedSolCoreSurfaceName(wc)
  if (hostOwnedSurfaceName) return hostOwnedSurfaceName === surfaceName

  return false
}

function getPlatformApiScope(
  wc: SolCoreSurfaceHostApiWebContents,
  surfaceName: SolCoreSurfaceName | null,
): Pick<ElectronContentViewPlatformApiContext, 'chatConversationId' | 'surfaceName' | 'href'> {
  return {
    chatConversationId: parseChatPageUrl(wc.url) ?? surfaceScopeOverrides.get(wc)?.chatConversationId ?? null,
    surfaceName,
    href: wc.url ?? null,
  }
}

function getPlatformApiContext(
  wc: SolCoreSurfaceHostApiWebContents,
  page: Record<string, unknown> | null,
): ElectronContentViewPlatformApiContext {
  const authorization = getRequestSurfaceAuthorization(wc, page ?? undefined)
  const surfaceName = authorization?.surfaceName ?? getActiveSolCoreSurfaceName(wc)
  const scope = getPlatformApiScope(wc, surfaceName)
  return {
    namespace: 'corona',
    apiVersion: 1,
    hostReady: true,
    webContentsId: typeof wc.id === 'number' ? wc.id : 0,
    page,
    authorizationSource: authorization?.source ?? null,
    ...scope,
  }
}

function installElectronContentViewPlatformApiBridge(
  wc: SolCoreSurfaceHostApiWebContents,
): (() => void) | null {
  const install = wc.platformApis?.install
  if (typeof install !== 'function') return null

  return install({
    namespace: 'corona',
    apiVersion: 1,
    channels: {
      request: SOL_CORE_API_REQUEST_CHANNEL,
      response: SOL_CORE_API_RESPONSE_CHANNEL,
      subscribe: SOL_CORE_API_SUBSCRIBE_CHANNEL,
      unsubscribe: SOL_CORE_API_UNSUBSCRIBE_CHANNEL,
      event: SOL_CORE_API_EVENT_CHANNEL,
      readyRequest: SOL_CORE_API_READY_REQUEST_CHANNEL,
      ready: SOL_CORE_API_READY_CHANNEL,
    },
    resolveContext: ({ page }) => getPlatformApiContext(wc, page),
    getCapabilities: (context) => getCoronaSurfaceCapabilitySnapshot(context.surfaceName),
    isAllowed: (path, kind, context) => Boolean(
      context.surfaceName &&
      isSolCoreHostApiPathAllowedForSurface(
        context.surfaceName,
        path,
        kind === 'request' ? 'request' : 'subscription',
      ),
    ),
    invoke: (path, args, context) => invokeSolCoreBrowserShellPath(
      path,
      args,
      getSolCoreSurfaceScope(wc, context.surfaceName),
    ),
    subscribe: (path, args, emit, context) => subscribeSolCoreBrowserShellPath(
      path,
      args,
      emit,
      getSolCoreSurfaceScope(wc, context.surfaceName),
    ),
    isContextCurrent: (context) => Boolean(
      context.surfaceName &&
      context.authorizationSource &&
      isAuthorizedSubscriptionSurfaceCurrent(wc, context.surfaceName, context.authorizationSource),
    ),
    classifyError: (error) => /Missing Corona capability|not allowed/u.test(errorMessage(error))
      ? 'MISSING_CAPABILITY'
      : null,
  })
}

function attachSolCoreSurfaceHostApiBridgeHandlers(
  wc: SolCoreSurfaceHostApiWebContents,
): SolCoreHostApiBridgeAttachment | null {
  const onMessage = wc.internalPages?.onMessage
  const canObserveRawIpc = typeof wc.addEventListener === 'function' &&
    typeof wc.removeEventListener === 'function'
  if (!onMessage && !canObserveRawIpc) return null

  const subscriptions = new Map<string, ActiveSolCoreHostApiSubscription>()
  const handledRequestIds = new Set<string>()
  const cleanups: Array<() => void> = []

  const cleanupSubscription = (subscriptionId: string) => {
    subscriptions.get(subscriptionId)?.unsubscribe()
    subscriptions.delete(subscriptionId)
  }

  const handleRequestPayload = (payload: unknown, pageInfo?: Record<string, unknown>) => {
    const request = toRequest(payload)
    if (!request) return
    if (handledRequestIds.has(request.requestId)) {
      if (isProjectGitPath(request.path)) {
        logDiffDebug('host:request:duplicate-ignored', {
          requestId: request.requestId,
          path: request.path,
          wcUrl: wc.url,
        })
      }
      return
    }
    const authorization = getRequestSurfaceAuthorization(wc, pageInfo)
    const surfaceName = authorization?.surfaceName ?? null
    if (isProjectGitPath(request.path)) {
      logDiffDebug('host:request', {
        requestId: request.requestId,
        path: request.path,
        surfaceName,
        authorizationSource: authorization?.source ?? null,
        wcUrl: wc.url,
        metadataSurfaceName: getHostOwnedSolCoreSurfaceName(wc),
        pageSurfaceName: getSolCoreSurfaceNameForPageInfo(pageInfo),
        pageUrl: toStringValue(pageInfo?.url),
        pagePath: toStringValue(pageInfo?.path) || toStringValue(pageInfo?.pattern),
        arg: summarizeSolCoreApiValue(request.args?.[0]),
      })
    }
    if (!surfaceName || !isSolCoreHostApiPathAllowedForSurface(surfaceName, request.path, 'request')) {
      if (isProjectGitPath(request.path)) {
        logDiffDebug('host:request:rejected', {
          requestId: request.requestId,
          path: request.path,
          surfaceName,
          wcUrl: wc.url,
        })
      }
      postResponse(wc, {
        requestId: request.requestId,
        success: false,
        error: `Corona API path is not allowed for this surface: ${request.path}`,
        errorCode: 'MISSING_CAPABILITY',
        errorDetails: { path: request.path, surfaceName },
      })
      return
    }
    handledRequestIds.add(request.requestId)
    void invokeSolCoreBrowserShellPath(request.path, request.args ?? [], getSolCoreSurfaceScope(wc, surfaceName))
      .then((result) => {
        const currentSurfaceName = getActiveSolCoreSurfaceName(wc)
        if (currentSurfaceName !== surfaceName) {
          if (isProjectGitPath(request.path)) {
            logDiffDebug('host:request:stale-surface', {
              requestId: request.requestId,
              path: request.path,
              surfaceName,
              currentSurfaceName,
              wcUrl: wc.url,
            })
          }
        }
        if (isProjectGitPath(request.path)) {
          logDiffDebug('host:response:success', {
            requestId: request.requestId,
            path: request.path,
            result: summarizeSolCoreApiValue(result),
          })
        }
        postResponse(wc, {
          requestId: request.requestId,
          success: true,
          result,
        })
      })
      .catch((error) => {
        const currentSurfaceName = getActiveSolCoreSurfaceName(wc)
        if (isProjectGitPath(request.path)) {
          logDiffDebug('host:response:error', {
            requestId: request.requestId,
            path: request.path,
            error: errorMessage(error),
            surfaceName,
            currentSurfaceName,
          })
        }
        postResponse(wc, {
          requestId: request.requestId,
          success: false,
          error: errorMessage(error),
          errorCode: /Missing Corona capability|not allowed/u.test(errorMessage(error))
            ? 'MISSING_CAPABILITY'
            : 'REQUEST_FAILED',
        })
      })
  }

  const handleReadyRequest = () => {
    postHostApiReady(wc)
  }

  const handleSubscribePayload = (payload: unknown, pageInfo?: Record<string, unknown>) => {
    const request = toSubscriptionRequest(payload)
    if (!request) return
    cleanupSubscription(request.subscriptionId)
    const authorization = getRequestSurfaceAuthorization(wc, pageInfo)
    const surfaceName = authorization?.surfaceName ?? null
    const authorizationSource = authorization?.source ?? null
    if (!surfaceName || !isSolCoreHostApiPathAllowedForSurface(surfaceName, request.path, 'subscription')) {
      postSubscriptionEvent(wc, {
        subscriptionId: request.subscriptionId,
        payload: {
          success: false,
          error: `Corona API subscription is not allowed for this surface: ${request.path}`,
          errorCode: 'MISSING_CAPABILITY',
        },
      })
      return
    }
    try {
      const unsubscribe = subscribeSolCoreBrowserShellPath(
        request.path,
        request.args ?? [],
        (eventPayload) => {
          if (
            !authorizationSource ||
            !isAuthorizedSubscriptionSurfaceCurrent(wc, surfaceName, authorizationSource)
          ) {
            cleanupSubscription(request.subscriptionId)
            return
          }
          postSubscriptionEvent(wc, {
            subscriptionId: request.subscriptionId,
            payload: eventPayload,
          })
        },
        getSolCoreSurfaceScope(wc, surfaceName),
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

  if (onMessage) {
    const onRequest = onMessage(SOL_CORE_API_REQUEST_CHANNEL, handleRequestPayload)
    if (onRequest) cleanups.push(onRequest)

    const onSubscribe = onMessage(SOL_CORE_API_SUBSCRIBE_CHANNEL, handleSubscribePayload)
    if (onSubscribe) cleanups.push(onSubscribe)

    const onUnsubscribe = onMessage(SOL_CORE_API_UNSUBSCRIBE_CHANNEL, handleUnsubscribePayload)
    if (onUnsubscribe) cleanups.push(onUnsubscribe)

    const onReadyRequest = onMessage(SOL_CORE_API_READY_REQUEST_CHANNEL, handleReadyRequest)
    if (onReadyRequest) cleanups.push(onReadyRequest)
  }

  if (canObserveRawIpc && wc.addEventListener && wc.removeEventListener) {
    const onRawIpcMessage = ((event: Event) => {
      const rawEvent = event as Event & { channel?: unknown; args?: unknown }
      if (rawEvent.channel !== CONTENT_VIEW_INTERNAL_PAGE_CHANNEL) return
      const envelope = toInternalPageMessageEnvelope(rawEvent.args)
      if (!envelope) return
      if (envelope.channel === SOL_CORE_API_REQUEST_CHANNEL) {
        handleRequestPayload(envelope.args, envelope.page)
      } else if (envelope.channel === SOL_CORE_API_SUBSCRIBE_CHANNEL) {
        handleSubscribePayload(envelope.args, envelope.page)
      } else if (envelope.channel === SOL_CORE_API_UNSUBSCRIBE_CHANNEL) {
        handleUnsubscribePayload(envelope.args)
      } else if (envelope.channel === SOL_CORE_API_READY_REQUEST_CHANNEL) {
        handleReadyRequest()
      }
    }) as EventListener
    wc.addEventListener('ipc-message', onRawIpcMessage)
    cleanups.push(() => wc.removeEventListener?.('ipc-message', onRawIpcMessage))
  }

  postHostApiReady(wc)

  return {
    hasPageMessageBridge: Boolean(onMessage),
    cleanup: () => {
      for (const subscription of subscriptions.values()) {
        subscription.unsubscribe()
      }
      subscriptions.clear()
      handledRequestIds.clear()
      for (const cleanup of cleanups) {
        cleanup()
      }
    },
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
  if (!getSolCoreSurfaceNameForUrl(rawUrl)) return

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
  const electronPlatformApiCleanup = installElectronContentViewPlatformApiBridge(wc)
  if (electronPlatformApiCleanup) {
    return () => {
      surfaceScopeOverrides.delete(wc)
      electronPlatformApiCleanup()
    }
  }

  let disposed = false
  const timeoutIds = new Set<ReturnType<typeof setTimeout>>()
  let activeAttachment: SolCoreHostApiBridgeAttachment | null = attachSolCoreSurfaceHostApiBridgeHandlers(wc)
  scheduleSolCoreInternalPageInfoRefresh(wc, wc.url, () => disposed, timeoutIds)
  const cleanupStateObserver = wc.observeState?.((state) => {
    scheduleSolCoreInternalPageInfoRefresh(wc, state.url ?? wc.url, () => disposed, timeoutIds)
  }) ?? null

  void (async () => {
    if (activeAttachment?.hasPageMessageBridge) return
    await waitForSolCoreSurfaceHostApiBridge(wc, () => disposed)
    if (disposed || activeAttachment?.hasPageMessageBridge) return
    const nextAttachment = attachSolCoreSurfaceHostApiBridgeHandlers(wc)
    if (!nextAttachment) return
    activeAttachment?.cleanup()
    activeAttachment = nextAttachment
  })()

  return () => {
    disposed = true
    surfaceScopeOverrides.delete(wc)
    cleanupStateObserver?.()
    for (const timeoutId of timeoutIds) {
      clearTimeout(timeoutId)
    }
    timeoutIds.clear()
    activeAttachment?.cleanup()
  }
}
