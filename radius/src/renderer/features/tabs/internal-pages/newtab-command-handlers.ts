import {
  isNewtabAttachFilesCommandUrl,
  isNewtabRemoveProjectCommandUrl,
  parseNewtabOpenUrlHashCommandUrl,
  parseNewtabOpenUrlInSplitHashCommandUrl,
  parseNewtabAttachProjectCommandUrl,
  parseNewtabSelectRecentProjectCommandUrl,
  parseNewtabSetDefaultBrowserCommandUrl,
  parseNewtabStartChatHtmlContentFromHashUrl,
  parseNewtabStartChatHashCommandUrl,
  parseNewtabStartChatRuntimeFromHashUrl,
  parseNewtabStartChatCommandUrl,
} from '@shared/internal-pages/newtab-commands'
import type { WebContentsHandle } from '../runtime/tab-manager'
import type { NewtabStartChatRequest } from './newtab-events'
import {
  clearWebContentsHash,
  fanOutInternalPageMessage,
  replaceWebContentsLocation,
  type NewtabHostWebContents,
} from './newtab-host-bridge'
import {
  CONTENT_VIEW_INTERNAL_PAGE_CHANNEL,
  normalizeInternalPageMessage,
} from './internal-page-message-envelope'
import { debugChatSend as logChatSendDebug } from '@renderer/features/chat/debug/chat-send-debug-log'
import type { DefaultBrowserStatus, SetDefaultBrowserResponse } from '@shared/default-browser/contracts'
import { isChatPageUrl } from '@shared/chat/chat-url'
import { normalizeTerminalCliAppId, type TerminalCliAppId } from '@shared/terminal/cli-apps'
import { isNewtabUrl, NEWTAB_URL, resolveInternalPageAlias } from '@shared/internal-pages/urls'
import {
  extractHtmlContentFromPayload,
  extractClientMessageIdFromPayload,
  extractDisplayTextFromPayload,
  extractImageAttachmentsFromPayload,
  extractMentionContextsFromPayload,
  extractQuoteAttachmentsFromPayload,
  extractRuntimeFromPayload,
  extractTabAttachmentsFromPayload,
  markUrlHandledOnce,
  shouldSkipDuplicateMessage as shouldSkipDuplicateMessageImpl,
  type DedupeWindowState,
  type HandledUrlsState,
} from './newtab-command-table'
import type { BrowserShellWorkspaceKind } from '@shared/worktrees/contracts'
import { isBrowserShellPermissionMode } from '@shared/chat/agent-permission-settings'
import type { BrowserShellPermissionMode } from '@shared/chat/contracts'
import {
  isPiCodexIntelligenceLevel,
  type PiCodexIntelligenceLevel,
} from '@shared/pi/codex-runtime-settings'
import {
  recordBenchmarkDuration,
  recordBenchmarkEvent,
} from '@renderer/features/tabs/lib/benchmark-diagnostics'

const NEWTAB_COMMAND_DEBUG_LOGS = import.meta.env?.VITE_NEWTAB_COMMAND_DEBUG_LOGS === '1'

function performanceNow(): number {
  return globalThis.performance?.now?.() ?? Date.now()
}

function logNewtabCommandDebug(message: string, detail?: unknown): void {
  if (!NEWTAB_COMMAND_DEBUG_LOGS) return
  if (detail === undefined) {
    console.info(message)
    return
  }
  console.info(message, detail)
}

export interface NewtabCommandHandlerState
  extends DedupeWindowState,
    HandledUrlsState {
  handledDefaultBrowserRequestIds?: Set<string>
  handledStartChatClientMessageIds?: Set<string>
}

interface NewtabCommandCallbacks {
  activeWebContents: WebContentsHandle
  state: NewtabCommandHandlerState
  onOpenUrl: (url: string, options?: { fullscreen?: boolean }) => void
  onOpenUrlInTab: (url: string) => void
  onOpenUrlInSplit: (url: string) => void
  onCloseBrowserTab: (request: { browserTabId: number }) => void
  onTerminalCommandRunningChanged: (request: { browserTabId: number; running: boolean }) => void
  onTerminalDisplayChanged: (request: {
    browserTabId: number
    title: string | null
    cliAppId: TerminalCliAppId | null
  }) => void
  onTerminalFocusChanged: (request: { browserTabId: number; focused: boolean }) => void
  onStartChat: (request: NewtabStartChatRequest) => void
  onAttachFiles: (request: { browserTabId: number }) => void
  onAttachProject: (request: { browserTabId: number }) => void
  onRemoveProject: (request: { browserTabId: number }) => void
  onArchiveRecentProject: (request: { browserTabId: number; path: string }) => void
  onRestoreArchivedProject: (request: { browserTabId: number; path: string }) => void
  onDeleteArchivedProject: (request: { browserTabId: number; path: string }) => void
  onSelectRecentProject: (request: {
    browserTabId: number
    path: string
    label: string
    kind?: BrowserShellWorkspaceKind
    workspaceId?: string
    sourceProjectPath?: string
  }) => void
  onDefaultBrowserStatusRequest: () => Promise<DefaultBrowserStatus> | DefaultBrowserStatus
  onSetDefaultBrowser: () => Promise<SetDefaultBrowserResponse> | SetDefaultBrowserResponse
  onSetDefaultChatEffort: (effort: PiCodexIntelligenceLevel) => Promise<unknown> | unknown
  onSetDefaultChatPermissions: (permissionMode: BrowserShellPermissionMode) => Promise<unknown> | unknown
  onReady: (request: { browserTabId: number }) => void
}

type RawIpcWebContents = WebContentsHandle & {
  addEventListener?: (type: string, listener: EventListener) => void
  removeEventListener?: (type: string, listener: EventListener) => void
}

const NEWTAB_INTERNAL_PAGE_BRIDGE_WAIT_TIMEOUT_MS = 2_000

interface NewtabCommandSubscribeOptions {
  signal?: AbortSignal
  bridgeWaitTimeoutMs?: number
}

function newtabSubscriptionAbortError(): Error {
  return new Error('[browser-shell] newtab command subscription aborted')
}

function newtabSubscriptionTimeoutError(): Error {
  return new Error('[browser-shell] newtab internal-page message bridge wait timed out')
}

function throwIfSubscriptionAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw newtabSubscriptionAbortError()
}

function shouldNotifyReadyAfterBridgeAttach(wc: NewtabHostWebContents): boolean {
  return isNewtabUrl(wc.url) || isChatPageUrl(wc.url)
}

/**
 * Restored/background Radius Core chat tabs can appear in `manager.list()` before
 * the native `internalPages.onMessage` bridge has hydrated. Do not resolve the
 * subscription with noop listeners in that window: wait for the real bridge via
 * native readiness signals, then the caller can mark this WebContents subscribed.
 */
function waitForNewtabInternalPageMessageBridge(
  wc: NewtabHostWebContents,
  options: NewtabCommandSubscribeOptions,
): Promise<void> {
  const waitStartedAtMs = performanceNow()
  const webContentsId = (wc as { id?: number }).id ?? null
  if (typeof wc.internalPages?.onMessage === 'function') {
    recordBenchmarkDuration('newtabCommand.bridgeWait.alreadyReady', waitStartedAtMs, {
      webContentsId,
    })
    return Promise.resolve()
  }

  const { signal } = options
  const timeoutMs = options.bridgeWaitTimeoutMs ?? NEWTAB_INTERNAL_PAGE_BRIDGE_WAIT_TIMEOUT_MS
  recordBenchmarkEvent('newtabCommand.bridgeWait.start', {
    timeoutMs,
    webContentsId,
    webContentsUrl: (wc as { url?: string }).url ?? null,
  })

  return new Promise((resolve, reject) => {
    let settled = false
    const cleanups: Array<() => void> = []

    const cleanup = () => {
      for (const unsubscribe of cleanups.splice(0)) {
        unsubscribe()
      }
    }

    const settle = (callback: () => void) => {
      if (settled) return
      settled = true
      cleanup()
      callback()
    }

    const resolveIfBridgeReady = (): boolean => {
      if (signal?.aborted) {
        recordBenchmarkDuration('newtabCommand.bridgeWait.aborted', waitStartedAtMs, {
          webContentsId,
        })
        settle(() => reject(newtabSubscriptionAbortError()))
        return true
      }
      if (typeof wc.internalPages?.onMessage !== 'function') return false
      recordBenchmarkDuration('newtabCommand.bridgeWait.resolved', waitStartedAtMs, {
        webContentsId,
      })
      settle(() => resolve())
      return true
    }

    const refreshThenCheck = () => {
      if (resolveIfBridgeReady()) return
      if (typeof wc.internalPages?.refreshInfo !== 'function') return
      const refreshStartedAtMs = performanceNow()
      recordBenchmarkEvent('newtabCommand.bridgeWait.refreshInfo.start', {
        webContentsId,
      })
      void wc.internalPages.refreshInfo()
        .then(() => {
          recordBenchmarkDuration('newtabCommand.bridgeWait.refreshInfo.result', refreshStartedAtMs, {
            webContentsId,
          })
          resolveIfBridgeReady()
        })
        .catch(() => {
          recordBenchmarkDuration('newtabCommand.bridgeWait.refreshInfo.failed', refreshStartedAtMs, {
            webContentsId,
          })
          resolveIfBridgeReady()
        })
    }

    if (typeof wc.internalPages?.whenReady === 'function') {
      const whenReadyStartedAtMs = performanceNow()
      recordBenchmarkEvent('newtabCommand.bridgeWait.whenReady.start', {
        webContentsId,
      })
      void wc.internalPages.whenReady()
        .then(() => {
          recordBenchmarkDuration('newtabCommand.bridgeWait.whenReady.result', whenReadyStartedAtMs, {
            webContentsId,
          })
          refreshThenCheck()
        })
        .catch(() => {
          recordBenchmarkDuration('newtabCommand.bridgeWait.whenReady.failed', whenReadyStartedAtMs, {
            webContentsId,
          })
          refreshThenCheck()
        })
    }

    if (typeof wc.observeState === 'function') {
      const unsubscribe = wc.observeState((state) => {
        if (state.ready === true) {
          recordBenchmarkEvent('newtabCommand.bridgeWait.observeStateReady', {
            webContentsId,
          })
          refreshThenCheck()
        }
      })
      if (settled) unsubscribe()
      else cleanups.push(unsubscribe)
    }

    if (signal) {
      const onAbort = () => {
        settle(() => reject(newtabSubscriptionAbortError()))
      }
      signal.addEventListener('abort', onAbort, { once: true })
      if (settled) signal.removeEventListener('abort', onAbort)
      else cleanups.push(() => signal.removeEventListener('abort', onAbort))
    }

    if (Number.isFinite(timeoutMs) && timeoutMs >= 0) {
      const timeoutId = setTimeout(() => {
        recordBenchmarkDuration('newtabCommand.bridgeWait.timeout', waitStartedAtMs, {
          timeoutMs,
          webContentsId,
        })
        settle(() => reject(newtabSubscriptionTimeoutError()))
      }, timeoutMs)
      if (settled) clearTimeout(timeoutId)
      else cleanups.push(() => clearTimeout(timeoutId))
    }

    refreshThenCheck()
  })
}

/**
 * Channels emitted by the newtab page over the typed internal-page bridge.
 * Ordered so the message handlers and the subscribe fan-out stay in sync.
 */
const PAGE_MESSAGE_CHANNELS = [
  'chat:open-url',
  'chat:open-url-in-split',
  'chat:terminal-focus-changed',
  'chat:attach-project',
  'chat:remove-project',
  'chat:archive-recent-project',
  'chat:restore-archived-project',
  'chat:delete-archived-project',
  'chat:select-recent-project',
  'newtab:open-url',
  'newtab:open-url-in-tab',
  'newtab:open-url-in-split',
  'terminal:close-browser-tab',
  'terminal:command-running-changed',
  'terminal:display-changed',
  'terminal:focus-changed',
  'newtab:start-chat',
  'newtab:attach-files',
  'newtab:attach-project',
  'newtab:remove-project',
  'newtab:archive-recent-project',
  'newtab:restore-archived-project',
  'newtab:delete-archived-project',
  'newtab:select-recent-project',
  'newtab:default-browser-status-request',
  'newtab:set-default-browser',
  'newtab:set-default-chat-effort',
  'newtab:set-default-chat-permissions',
  'newtab:ready',
] as const

type PageMessageChannel = (typeof PAGE_MESSAGE_CHANNELS)[number]
type PageMessagePayload = Record<string, unknown>

function toPageMessagePayload(payload: unknown): PageMessagePayload {
  return payload !== null && typeof payload === 'object' ? payload as PageMessagePayload : {}
}

export function createNewtabCommandHandlers(callbacks: NewtabCommandCallbacks) {
  const {
    activeWebContents,
    state,
    onOpenUrl,
    onOpenUrlInTab,
    onOpenUrlInSplit,
    onCloseBrowserTab,
    onTerminalCommandRunningChanged,
    onTerminalDisplayChanged,
    onTerminalFocusChanged,
    onStartChat,
    onAttachFiles,
    onAttachProject,
    onRemoveProject,
    onArchiveRecentProject,
    onRestoreArchivedProject,
    onDeleteArchivedProject,
    onSelectRecentProject,
    onDefaultBrowserStatusRequest,
    onSetDefaultBrowser,
    onSetDefaultChatEffort,
    onSetDefaultChatPermissions,
    onReady,
  } = callbacks
  const typed = activeWebContents as NewtabHostWebContents

  const shouldSkipDuplicateMessage = (channel: string, payload: unknown): boolean =>
    shouldSkipDuplicateMessageImpl(state, channel, payload)

  const handleOpenUrl = (rawPayload: unknown) => {
    const payload = toPageMessagePayload(rawPayload)
    const duplicate = shouldSkipDuplicateMessage('newtab:open-url', rawPayload)
    const url = String(payload?.url || '')
    if (duplicate) return
    if (url) onOpenUrl(resolveInternalPageAlias(url), {
      fullscreen: payload?.fullscreen === true,
    })
  }

  const handleOpenUrlInSplit = (rawPayload: unknown) => {
    const payload = toPageMessagePayload(rawPayload)
    const duplicate = shouldSkipDuplicateMessage('newtab:open-url-in-split', rawPayload)
    const url = String(payload?.url || '')
    if (duplicate) return
    if (url) onOpenUrlInSplit(resolveInternalPageAlias(url))
  }

  const handleOpenUrlInTab = (rawPayload: unknown) => {
    const payload = toPageMessagePayload(rawPayload)
    const duplicate = shouldSkipDuplicateMessage('newtab:open-url-in-tab', rawPayload)
    const url = String(payload?.url || '')
    if (duplicate) return
    if (url) onOpenUrlInTab(resolveInternalPageAlias(url))
  }

  const handleCloseBrowserTab = (rawPayload: unknown) => {
    const duplicate = shouldSkipDuplicateMessage('terminal:close-browser-tab', rawPayload)
    if (duplicate) return
    onCloseBrowserTab({ browserTabId: activeWebContents.id })
  }

  const handleTerminalFocusChanged = (rawPayload: unknown) => {
    const payload = toPageMessagePayload(rawPayload)
    const duplicate = shouldSkipDuplicateMessage('terminal:focus-changed', rawPayload)
    if (duplicate) return
    onTerminalFocusChanged({
      browserTabId: activeWebContents.id,
      focused: payload?.focused === true,
    })
  }

  const handleTerminalCommandRunningChanged = (rawPayload: unknown) => {
    const payload = toPageMessagePayload(rawPayload)
    onTerminalCommandRunningChanged({
      browserTabId: activeWebContents.id,
      running: payload?.running === true,
    })
  }

  const handleTerminalDisplayChanged = (rawPayload: unknown) => {
    const payload = toPageMessagePayload(rawPayload)
    const title = typeof payload?.title === 'string' ? payload.title.trim() : ''
    onTerminalDisplayChanged({
      browserTabId: activeWebContents.id,
      title: title || null,
      cliAppId: normalizeTerminalCliAppId(payload?.cliAppId),
    })
  }

  const handleStartChat = (rawPayload: unknown) => {
    const rawPagePayload = toPageMessagePayload(rawPayload)
    const prompt = String(rawPagePayload?.prompt || '').trim()
    logChatSendDebug('newtab-command:typed-start-chat-received', {
      browserTabId: activeWebContents.id,
      promptLength: prompt.length,
      hasRuntime: Boolean(rawPagePayload.runtime),
      mentionContextCount: Array.isArray(rawPagePayload.mentionContexts) ? rawPagePayload.mentionContexts.length : 0,
      imageAttachmentCount: Array.isArray(rawPagePayload.imageAttachments) ? rawPagePayload.imageAttachments.length : 0,
    })
    if (prompt) {
      const runtime = extractRuntimeFromPayload(rawPagePayload)
      const mentionContexts = extractMentionContextsFromPayload(rawPagePayload)
      const htmlContent = extractHtmlContentFromPayload(rawPagePayload)
      const imageAttachments = extractImageAttachmentsFromPayload(rawPagePayload)
      const clientMessageId = extractClientMessageIdFromPayload(rawPagePayload)
      const displayText = extractDisplayTextFromPayload(rawPagePayload)
      const quoteAttachments = extractQuoteAttachmentsFromPayload(rawPagePayload)
      const tabAttachments = extractTabAttachmentsFromPayload(rawPagePayload)
      if (clientMessageId) {
        const handledIds = state.handledStartChatClientMessageIds ?? new Set<string>()
        state.handledStartChatClientMessageIds = handledIds
        if (handledIds.has(clientMessageId)) {
          logChatSendDebug('newtab-command:typed-start-chat-deduped-by-client-id', {
            browserTabId: activeWebContents.id,
            clientMessageId,
          })
          return
        }
        handledIds.add(clientMessageId)
      }
      // Dedupe on everything except imageAttachments — their data URLs are
      // too large to stringify into the key.
      const payload = {
        prompt,
        ...(runtime ? { runtime } : {}),
        ...(mentionContexts?.length ? { mentionContexts } : {}),
        ...(htmlContent ? { htmlContent } : {}),
      }
      const duplicate = shouldSkipDuplicateMessage('newtab:start-chat', payload)
      if (duplicate) {
        logChatSendDebug('newtab-command:typed-start-chat-deduped', {
          browserTabId: activeWebContents.id,
          promptLength: prompt.length,
        })
        return
      }
      logChatSendDebug('newtab-command:dispatch-start-chat', {
        browserTabId: activeWebContents.id,
        promptLength: prompt.length,
        navigationMode: 'replace',
        hasRuntime: Boolean(runtime),
        mentionContextCount: mentionContexts?.length ?? 0,
        imageAttachmentCount: imageAttachments?.length ?? 0,
      })
      onStartChat({
        prompt,
        browserTabId: activeWebContents.id,
        navigationMode: 'replace',
        runtime,
        mentionContexts,
        htmlContent,
        imageAttachments,
        ...(clientMessageId ? { clientMessageId } : {}),
        ...(displayText ? { displayText } : {}),
        ...(quoteAttachments?.length ? { quoteAttachments } : {}),
        ...(tabAttachments?.length ? { tabAttachments } : {}),
      })
    }
  }

  const dedupedTabIdHandler = (
    channel: PageMessageChannel,
    dispatch: (request: { browserTabId: number }) => void,
  ) => (payload: unknown) => {
    const duplicate = shouldSkipDuplicateMessage(channel, payload)
    if (duplicate) return
    dispatch({ browserTabId: activeWebContents.id })
  }

  const handleAttachProject = dedupedTabIdHandler('newtab:attach-project', onAttachProject)
  const handleChatAttachProject = dedupedTabIdHandler('chat:attach-project', onAttachProject)
  const handleAttachFiles = dedupedTabIdHandler('newtab:attach-files', onAttachFiles)
  const handleRemoveProject = dedupedTabIdHandler('newtab:remove-project', onRemoveProject)
  const handleChatRemoveProject = dedupedTabIdHandler('chat:remove-project', onRemoveProject)

  const handleArchiveRecentProject = (rawPayload: unknown) => {
    const payload = toPageMessagePayload(rawPayload)
    const path = String(payload?.path || '').trim()
    if (!path) return
    const eventPayload = { path }
    const duplicate = shouldSkipDuplicateMessage('newtab:archive-recent-project', eventPayload)
    if (duplicate) return
    onArchiveRecentProject({ browserTabId: activeWebContents.id, path })
  }

  const pathActionHandler = (
    channel: PageMessageChannel,
    action: (request: { browserTabId: number; path: string }) => void,
  ) => (rawPayload: unknown) => {
    const payload = toPageMessagePayload(rawPayload)
    const path = String(payload?.path || '').trim()
    if (!path || shouldSkipDuplicateMessage(channel, { path })) return
    action({ browserTabId: activeWebContents.id, path })
  }

  const handleRestoreArchivedProject = pathActionHandler(
    'newtab:restore-archived-project',
    onRestoreArchivedProject,
  )
  const handleDeleteArchivedProject = pathActionHandler(
    'newtab:delete-archived-project',
    onDeleteArchivedProject,
  )

  const handleSelectRecentProject = (rawPayload: unknown) => {
    const payload = toPageMessagePayload(rawPayload)
    const path = String(payload?.path || '').trim()
    const label = String(payload?.label || '').trim()
    const rawKind = String(payload?.kind || '').trim()
    const workspaceId = String(payload?.workspaceId || '').trim()
    const sourceProjectPath = String(payload?.sourceProjectPath || '').trim()
    if (!path || !label) return
    const kind: BrowserShellWorkspaceKind | undefined =
      rawKind === 'worktree' || rawKind === 'project' ? rawKind : undefined
    const eventPayload = {
      path,
      label,
      ...(kind ? { kind } : {}),
      ...(workspaceId ? { workspaceId } : {}),
      ...(sourceProjectPath ? { sourceProjectPath } : {}),
    }
    const duplicate = shouldSkipDuplicateMessage('newtab:select-recent-project', eventPayload)
    if (duplicate) return
    onSelectRecentProject({ browserTabId: activeWebContents.id, ...eventPayload })
  }

  // `newtab:ready` can reach us twice for a single initialization: once via the
  // raw `ipc-message` listener active during the bridge-wait window, and again
  // via the synthetic `shouldNotifyReadyAfterBridgeAttach` catch-up call once the
  // typed bridge attaches. Notify the caller only once so `onReady` consumers
  // don't double-fire.
  let readyNotified = false
  const handleReady = () => {
    if (readyNotified) return
    readyNotified = true
    recordBenchmarkEvent('newtabCommand.ready', {
      webContentsId: activeWebContents.id,
      webContentsUrl: activeWebContents.url,
    })
    onReady({ browserTabId: activeWebContents.id })
  }

  const postDefaultBrowserStatus = (status: DefaultBrowserStatus) => {
    logNewtabCommandDebug('[browser-shell:newtab-command] default-browser status response', status)
    fanOutInternalPageMessage(typed, 'newtab:default-browser-status', status)
  }

  const handleDefaultBrowserStatusRequest = () => {
    logNewtabCommandDebug('[browser-shell:newtab-command] default-browser status request')
    const statusStartedAtMs = performanceNow()
    recordBenchmarkEvent('newtabCommand.defaultBrowserStatus.request', {
      webContentsId: activeWebContents.id,
      webContentsUrl: activeWebContents.url,
    })
    void Promise.resolve(onDefaultBrowserStatusRequest())
      .then((status) => {
        recordBenchmarkDuration('newtabCommand.defaultBrowserStatus.result', statusStartedAtMs, {
          canPrompt: status.canPrompt,
          isDefault: status.isDefault,
          webContentsId: activeWebContents.id,
        })
        postDefaultBrowserStatus(status)
      })
      .catch((error: unknown) => {
        recordBenchmarkDuration('newtabCommand.defaultBrowserStatus.failed', statusStartedAtMs, {
          error: error instanceof Error ? error.message : String(error),
          webContentsId: activeWebContents.id,
        })
        console.warn('[browser-shell] failed to read default browser status', error)
      })
  }

  const dispatchSetDefaultBrowser = (
    rawPayload: unknown,
    source: 'hash' | 'typed',
  ) => {
    const payload = toPageMessagePayload(rawPayload)
    const requestId = typeof payload.requestId === 'string' ? payload.requestId.trim() : ''
    if (requestId) {
      const handledRequestIds = state.handledDefaultBrowserRequestIds ?? new Set<string>()
      state.handledDefaultBrowserRequestIds = handledRequestIds
      if (handledRequestIds.has(requestId)) {
        logNewtabCommandDebug('[browser-shell:newtab-command] default-browser set request deduped', {
          browserTabId: activeWebContents.id,
          url: activeWebContents.url,
          requestId,
          source,
        })
        return
      }
      handledRequestIds.add(requestId)
    }

    const duplicate = shouldSkipDuplicateMessage(
      'newtab:set-default-browser',
      requestId ? { requestId } : {},
    )
    if (duplicate) {
      logNewtabCommandDebug('[browser-shell:newtab-command] default-browser set request deduped', {
        browserTabId: activeWebContents.id,
        url: activeWebContents.url,
        requestId: requestId || null,
        source,
      })
      return
    }
    logNewtabCommandDebug('[browser-shell:newtab-command] default-browser set request', {
      browserTabId: activeWebContents.id,
      url: activeWebContents.url,
      requestId: requestId || null,
      source,
    })
    const setStartedAtMs = performanceNow()
    recordBenchmarkEvent('newtabCommand.defaultBrowserSet.request', {
      requestId: requestId || null,
      source,
      webContentsId: activeWebContents.id,
      webContentsUrl: activeWebContents.url,
    })
    void Promise.resolve(onSetDefaultBrowser())
      .then((status) => {
        recordBenchmarkDuration('newtabCommand.defaultBrowserSet.result', setStartedAtMs, {
          canPrompt: status.canPrompt,
          isDefault: status.isDefault,
          requestId: requestId || null,
          source,
          webContentsId: activeWebContents.id,
        })
        postDefaultBrowserStatus(status)
      })
      .catch((error: unknown) => {
        recordBenchmarkDuration('newtabCommand.defaultBrowserSet.failed', setStartedAtMs, {
          error: error instanceof Error ? error.message : String(error),
          requestId: requestId || null,
          source,
          webContentsId: activeWebContents.id,
        })
        console.warn('[browser-shell] failed to request default browser status', error)
      })
  }

  const handleSetDefaultBrowser = (rawPayload: unknown) => {
    dispatchSetDefaultBrowser(rawPayload, 'typed')
  }

  const handleSetDefaultChatPermissions = (rawPayload: unknown) => {
    const payload = toPageMessagePayload(rawPayload)
    if (!isBrowserShellPermissionMode(payload.permissionMode)) return
    if (shouldSkipDuplicateMessage('newtab:set-default-chat-permissions', payload)) return
    void Promise.resolve(onSetDefaultChatPermissions(payload.permissionMode)).catch((error: unknown) => {
      console.warn('[browser-shell] failed to set default chat permissions', error)
    })
  }

  const handleSetDefaultChatEffort = (rawPayload: unknown) => {
    const payload = toPageMessagePayload(rawPayload)
    if (!isPiCodexIntelligenceLevel(payload.effort)) return
    if (shouldSkipDuplicateMessage('newtab:set-default-chat-effort', payload)) return
    void Promise.resolve(onSetDefaultChatEffort(payload.effort)).catch((error: unknown) => {
      console.warn('[browser-shell] failed to set default chat effort', error)
    })
  }

  const messageHandlersByChannel: Record<PageMessageChannel, (payload: unknown) => void> = {
    'chat:open-url': handleOpenUrl,
    'chat:open-url-in-split': handleOpenUrlInSplit,
    'chat:terminal-focus-changed': handleTerminalFocusChanged,
    'chat:attach-project': handleChatAttachProject,
    'chat:remove-project': handleChatRemoveProject,
    'chat:archive-recent-project': handleArchiveRecentProject,
    'chat:restore-archived-project': handleRestoreArchivedProject,
    'chat:delete-archived-project': handleDeleteArchivedProject,
    'chat:select-recent-project': handleSelectRecentProject,
    'newtab:open-url': handleOpenUrl,
    'newtab:open-url-in-tab': handleOpenUrlInTab,
    'newtab:open-url-in-split': handleOpenUrlInSplit,
    'terminal:close-browser-tab': handleCloseBrowserTab,
    'terminal:command-running-changed': handleTerminalCommandRunningChanged,
    'terminal:display-changed': handleTerminalDisplayChanged,
    'terminal:focus-changed': handleTerminalFocusChanged,
    'newtab:start-chat': handleStartChat,
    'newtab:attach-files': handleAttachFiles,
    'newtab:attach-project': handleAttachProject,
    'newtab:remove-project': handleRemoveProject,
    'newtab:archive-recent-project': handleArchiveRecentProject,
    'newtab:restore-archived-project': handleRestoreArchivedProject,
    'newtab:delete-archived-project': handleDeleteArchivedProject,
    'newtab:select-recent-project': handleSelectRecentProject,
    'newtab:default-browser-status-request': handleDefaultBrowserStatusRequest,
    'newtab:set-default-browser': handleSetDefaultBrowser,
    'newtab:set-default-chat-effort': handleSetDefaultChatEffort,
    'newtab:set-default-chat-permissions': handleSetDefaultChatPermissions,
    'newtab:ready': handleReady,
  }

  const handlePageMessage = (channel: string, payload: unknown): boolean => {
    const message = normalizeInternalPageMessage(channel, payload)
    if (!message) return false
    const handler = messageHandlersByChannel[message.channel as PageMessageChannel]
    if (!handler) return false
    handler(message.payload)
    return true
  }

  /**
   * Hash-command branches whose handler shape is identical: gate via
   * `markUrlHandledOnce`, dispatch with `{ browserTabId }`, clear the hash,
   * return true. The start-chat / open-url branches stay inline below
   * because they carry unique navigation/dedup semantics.
   */
  const SIMPLE_HASH_COMMANDS: Array<{
    isMatch: (rawUrl: string | undefined) => boolean
    run: () => void
  }> = [
    {
      isMatch: isNewtabAttachFilesCommandUrl,
      run: () => onAttachFiles({ browserTabId: activeWebContents.id }),
    },
    {
      isMatch: isNewtabRemoveProjectCommandUrl,
      run: () => onRemoveProject({ browserTabId: activeWebContents.id }),
    },
  ]

  const tryHandleSimpleHashCommand = (rawUrl: string | undefined): boolean => {
    if (!rawUrl) return false
    const attachProject = parseNewtabAttachProjectCommandUrl(rawUrl)
    if (attachProject) {
      const alreadyHandled = markUrlHandledOnce(state, rawUrl)
      if (alreadyHandled) {
        return true
      }
      const duplicate = shouldSkipDuplicateMessage('newtab:attach-project', attachProject)
      if (duplicate) {
        clearWebContentsHash(typed)
        return true
      }
      onAttachProject({ browserTabId: activeWebContents.id })
      clearWebContentsHash(typed)
      return true
    }
    for (const command of SIMPLE_HASH_COMMANDS) {
      if (!command.isMatch(rawUrl)) continue
      if (markUrlHandledOnce(state, rawUrl)) return true
      command.run()
      clearWebContentsHash(typed)
      return true
    }
    return false
  }

  return {
    handlePageMessage(channel: string, payload: unknown): boolean {
      return handlePageMessage(channel, payload)
    },

    async subscribe(options: NewtabCommandSubscribeOptions = {}): Promise<() => void> {
      const subscribeStartedAtMs = performanceNow()
      recordBenchmarkEvent('newtabCommand.handler.subscribe.start', {
        webContentsId: activeWebContents.id,
        webContentsUrl: activeWebContents.url,
      })
      const unsubscribers: Array<() => void> = []
      let cleanedUp = false
      const cleanup = () => {
        if (cleanedUp) return
        cleanedUp = true
        const cleanupStartedAtMs = performanceNow()
        recordBenchmarkEvent('newtabCommand.handler.subscribe.cleanup', {
          listenerCount: unsubscribers.length,
          webContentsId: activeWebContents.id,
          webContentsUrl: activeWebContents.url,
        })
        for (const unsubscribe of unsubscribers) unsubscribe()
        recordBenchmarkDuration('newtabCommand.handler.subscribe.cleanup.total', cleanupStartedAtMs, {
          listenerCount: unsubscribers.length,
          webContentsId: activeWebContents.id,
        })
      }

      let typedMessageBridgeAttached = false
      const rawWebContents = activeWebContents as RawIpcWebContents
      if (
        typeof rawWebContents.addEventListener === 'function' &&
        typeof rawWebContents.removeEventListener === 'function'
      ) {
        const onRawIpcMessage = ((event: Event) => {
          if (typedMessageBridgeAttached) return
          const rawEvent = event as Event & { channel?: unknown; args?: unknown }
          if (rawEvent.channel !== CONTENT_VIEW_INTERNAL_PAGE_CHANNEL) return
          handlePageMessage(CONTENT_VIEW_INTERNAL_PAGE_CHANNEL, rawEvent.args)
        }) as EventListener
        rawWebContents.addEventListener('ipc-message', onRawIpcMessage)
        unsubscribers.push(() => rawWebContents.removeEventListener?.('ipc-message', onRawIpcMessage))
        recordBenchmarkEvent('newtabCommand.handler.subscribe.rawIpcAttached', {
          webContentsId: activeWebContents.id,
        })
      }

      try {
        if (typeof typed.internalPages?.onMessage !== 'function') {
          try {
            const refreshStartedAtMs = performanceNow()
            await typed.internalPages?.refreshInfo?.()
            recordBenchmarkDuration('newtabCommand.handler.subscribe.refreshInfo', refreshStartedAtMs, {
              hasInternalPages: Boolean(typed.internalPages),
              webContentsId: activeWebContents.id,
            })
          } catch (error: unknown) {
            recordBenchmarkEvent('newtabCommand.handler.subscribe.refreshInfoFailed', {
              error: error instanceof Error ? error.message : String(error),
              webContentsId: activeWebContents.id,
            })
            console.warn('[browser-shell] refresh internal page info failed', error)
          }
        } else {
          recordBenchmarkEvent('newtabCommand.handler.subscribe.refreshInfoSkipped', {
            hasInfo: Boolean(typed.internalPages.getInfo?.()),
            reason: 'on-message-ready',
            webContentsId: activeWebContents.id,
          })
        }

        const bridgeWaitStartedAtMs = performanceNow()
        await waitForNewtabInternalPageMessageBridge(typed, options)
        recordBenchmarkDuration('newtabCommand.handler.subscribe.bridgeWait', bridgeWaitStartedAtMs, {
          webContentsId: activeWebContents.id,
        })
        throwIfSubscriptionAborted(options.signal)

        const internalPages = typed.internalPages
        if (typeof internalPages?.onMessage !== 'function') {
          throw new Error('[browser-shell] newtab internal-page message bridge was not available after ready')
        }

        const listenerAttachStartedAtMs = performanceNow()
        for (const channel of PAGE_MESSAGE_CHANNELS) {
          const handler = messageHandlersByChannel[channel]
          const unsubscribe = internalPages.onMessage(channel, handler)
          if (typeof unsubscribe === 'function') unsubscribers.push(unsubscribe)
        }
        recordBenchmarkDuration('newtabCommand.handler.subscribe.listenersAttached', listenerAttachStartedAtMs, {
          channelCount: PAGE_MESSAGE_CHANNELS.length,
          listenerCount: unsubscribers.length,
          webContentsId: activeWebContents.id,
        })
        typedMessageBridgeAttached = true
        if (shouldNotifyReadyAfterBridgeAttach(typed)) {
          recordBenchmarkEvent('newtabCommand.handler.subscribe.readyCatchup', {
            webContentsId: activeWebContents.id,
            webContentsUrl: activeWebContents.url,
          })
          handleReady()
        }

        recordBenchmarkDuration('newtabCommand.handler.subscribe.total', subscribeStartedAtMs, {
          listenerCount: unsubscribers.length,
          webContentsId: activeWebContents.id,
        })
        return cleanup
      } catch (error) {
        recordBenchmarkDuration('newtabCommand.handler.subscribe.failed', subscribeStartedAtMs, {
          error: error instanceof Error ? error.message : String(error),
          webContentsId: activeWebContents.id,
        })
        cleanup()
        throw error
      }
    },

    observeStateUrl(rawUrl: string | undefined, options?: { source?: 'navigation' | 'state' }): boolean {
      const openUrlInSplit = parseNewtabOpenUrlInSplitHashCommandUrl(rawUrl)
      const openUrl = parseNewtabOpenUrlHashCommandUrl(rawUrl)
      const setDefaultBrowser = parseNewtabSetDefaultBrowserCommandUrl(rawUrl)
      const hashPrompt = parseNewtabStartChatHashCommandUrl(rawUrl)
      const prompt = parseNewtabStartChatCommandUrl(rawUrl)
      if (setDefaultBrowser && rawUrl) {
        if (markUrlHandledOnce(state, rawUrl)) return true
        clearWebContentsHash(typed)
        dispatchSetDefaultBrowser(setDefaultBrowser, 'hash')
        return true
      }

      if (openUrlInSplit && rawUrl) {
        if (state.handledCommandUrls.has(rawUrl)) return true
        state.handledCommandUrls.add(rawUrl)
        clearWebContentsHash(typed)
        const payload = { url: openUrlInSplit }
        if (shouldSkipDuplicateMessage('newtab:open-url-in-split', payload)) {
          return true
        }
        onOpenUrlInSplit(resolveInternalPageAlias(openUrlInSplit))
        return true
      }

      if (openUrl && rawUrl) {
        if (state.handledCommandUrls.has(rawUrl)) return true
        state.handledCommandUrls.add(rawUrl)
        clearWebContentsHash(typed)
        const payload = { url: openUrl }
        if (shouldSkipDuplicateMessage('newtab:open-url', payload)) {
          return true
        }
        onOpenUrl(resolveInternalPageAlias(openUrl))
        return true
      }

      if (hashPrompt && rawUrl) {
        if (state.handledCommandUrls.has(rawUrl)) return true
        state.handledCommandUrls.add(rawUrl)
        clearWebContentsHash(typed)
        const hashRuntime = parseNewtabStartChatRuntimeFromHashUrl(rawUrl) ?? undefined
        const hashHtmlContent = parseNewtabStartChatHtmlContentFromHashUrl(rawUrl) ?? undefined
        const payload = {
          prompt: hashPrompt,
          ...(hashRuntime ? { runtime: hashRuntime } : {}),
          ...(hashHtmlContent ? { htmlContent: hashHtmlContent } : {}),
        }
        if (shouldSkipDuplicateMessage('newtab:start-chat', payload)) {
          logChatSendDebug('newtab-command:hash-start-chat-deduped', {
            browserTabId: activeWebContents.id,
            promptLength: hashPrompt.length,
          })
          return true
        }
        logChatSendDebug('newtab-command:hash-start-chat', {
          browserTabId: activeWebContents.id,
          promptLength: hashPrompt.length,
          hasRuntime: Boolean(hashRuntime),
          hasHtmlContent: Boolean(hashHtmlContent),
        })
        onStartChat({
          prompt: hashPrompt,
          browserTabId: activeWebContents.id,
          navigationMode: 'replace',
          runtime: hashRuntime,
          htmlContent: hashHtmlContent,
        })
        return true
      }

      if (prompt && rawUrl && !state.handledCommandUrls.has(rawUrl)) {
        state.handledCommandUrls.add(rawUrl)
        if (options?.source !== 'navigation') {
          replaceWebContentsLocation(typed, NEWTAB_URL)
        }
        const payload = { prompt }
        if (shouldSkipDuplicateMessage('newtab:start-chat', payload)) {
          logChatSendDebug('newtab-command:query-start-chat-deduped', {
            browserTabId: activeWebContents.id,
            promptLength: prompt.length,
            source: options?.source ?? 'state',
          })
          return true
        }
        logChatSendDebug('newtab-command:query-start-chat', {
          browserTabId: activeWebContents.id,
          promptLength: prompt.length,
          source: options?.source ?? 'state',
          navigationMode: options?.source === 'navigation' ? 'push' : 'replace',
        })
        onStartChat({
          prompt,
          browserTabId: activeWebContents.id,
          navigationMode: options?.source === 'navigation' ? 'push' : 'replace',
        })
        return true
      }
      if (prompt && rawUrl) {
        return true
      }

      // Each hash signal includes a unique Date.now() suffix, so the permanent
      // handled-set is safe and avoids double-firing when the contentview
      // emits the same URL twice (e.g. once before and once after the host
      // clears the hash via executeJavaScript).
      if (tryHandleSimpleHashCommand(rawUrl)) return true

      const selectRecentProject = parseNewtabSelectRecentProjectCommandUrl(rawUrl)
      if (selectRecentProject && rawUrl) {
        if (markUrlHandledOnce(state, rawUrl)) return true
        onSelectRecentProject({
          browserTabId: activeWebContents.id,
          path: selectRecentProject.path,
          label: selectRecentProject.label,
          kind: selectRecentProject.kind,
          workspaceId: selectRecentProject.workspaceId,
          sourceProjectPath: selectRecentProject.sourceProjectPath,
        })
        clearWebContentsHash(typed)
        return true
      }
      return false
    },
  }
}
