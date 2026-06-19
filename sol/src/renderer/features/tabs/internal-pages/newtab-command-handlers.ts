import {
  isNewtabAttachFilesCommandUrl,
  isNewtabRemoveProjectCommandUrl,
  parseNewtabOpenUrlHashCommandUrl,
  parseNewtabAttachProjectCommandUrl,
  parseNewtabSelectRecentProjectCommandUrl,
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
import type { DefaultBrowserStatus, SetDefaultBrowserResponse } from '@shared/default-browser/contracts'
import { NEWTAB_URL, resolveInternalPageAlias } from '@shared/internal-pages/urls'
import {
  extractHtmlContentFromPayload,
  extractImageAttachmentsFromPayload,
  extractMentionContextsFromPayload,
  extractRuntimeFromPayload,
  markUrlHandledOnce,
  shouldSkipDuplicateMessage as shouldSkipDuplicateMessageImpl,
  type DedupeWindowState,
  type HandledUrlsState,
} from './newtab-command-table'
import type { BrowserShellWorkspaceKind } from '@shared/worktrees/contracts'

export interface NewtabCommandHandlerState
  extends DedupeWindowState,
    HandledUrlsState {}

interface NewtabCommandCallbacks {
  activeWebContents: WebContentsHandle
  state: NewtabCommandHandlerState
  onOpenUrl: (url: string) => void
  onStartChat: (request: NewtabStartChatRequest) => void
  onAttachFiles: (request: { browserTabId: number }) => void
  onAttachProject: (request: { browserTabId: number }) => void
  onRemoveProject: (request: { browserTabId: number }) => void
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
  onReady: (request: { browserTabId: number }) => void
}

/**
 * Channels emitted by the newtab page over the typed internal-page bridge.
 * Ordered so the message handlers and the subscribe fan-out stay in sync.
 */
const PAGE_MESSAGE_CHANNELS = [
  'newtab:open-url',
  'newtab:start-chat',
  'newtab:attach-files',
  'newtab:attach-project',
  'newtab:remove-project',
  'newtab:select-recent-project',
  'newtab:default-browser-status-request',
  'newtab:set-default-browser',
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
    onStartChat,
    onAttachFiles,
    onAttachProject,
    onRemoveProject,
    onSelectRecentProject,
    onDefaultBrowserStatusRequest,
    onSetDefaultBrowser,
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
    if (url) onOpenUrl(resolveInternalPageAlias(url))
  }

  const handleStartChat = (rawPayload: unknown) => {
    const rawPagePayload = toPageMessagePayload(rawPayload)
    const prompt = String(rawPagePayload?.prompt || '').trim()
    if (prompt) {
      const runtime = extractRuntimeFromPayload(rawPagePayload)
      const mentionContexts = extractMentionContextsFromPayload(rawPagePayload)
      const htmlContent = extractHtmlContentFromPayload(rawPagePayload)
      const imageAttachments = extractImageAttachmentsFromPayload(rawPagePayload)
      // Dedupe on everything except imageAttachments — their data URLs are
      // too large to stringify into the key.
      const payload = {
        prompt,
        ...(runtime ? { runtime } : {}),
        ...(mentionContexts?.length ? { mentionContexts } : {}),
        ...(htmlContent ? { htmlContent } : {}),
      }
      const duplicate = shouldSkipDuplicateMessage('newtab:start-chat', payload)
      if (duplicate) return
      onStartChat({
        prompt,
        browserTabId: activeWebContents.id,
        navigationMode: 'replace',
        runtime,
        mentionContexts,
        htmlContent,
        imageAttachments,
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
  const handleAttachFiles = dedupedTabIdHandler('newtab:attach-files', onAttachFiles)
  const handleRemoveProject = dedupedTabIdHandler('newtab:remove-project', onRemoveProject)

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

  const handleReady = () => {
    onReady({ browserTabId: activeWebContents.id })
  }

  const postDefaultBrowserStatus = (status: DefaultBrowserStatus) => {
    console.info('[browser-shell:newtab-command] default-browser status response', status)
    fanOutInternalPageMessage(typed, 'newtab:default-browser-status', status)
  }

  const handleDefaultBrowserStatusRequest = () => {
    console.info('[browser-shell:newtab-command] default-browser status request')
    void Promise.resolve(onDefaultBrowserStatusRequest())
      .then(postDefaultBrowserStatus)
      .catch((error: unknown) => {
        console.warn('[browser-shell] failed to read default browser status', error)
      })
  }

  const handleSetDefaultBrowser = () => {
    console.info('[browser-shell:newtab-command] default-browser set request')
    void Promise.resolve(onSetDefaultBrowser())
      .then(postDefaultBrowserStatus)
      .catch((error: unknown) => {
        console.warn('[browser-shell] failed to request default browser status', error)
      })
  }

  const messageHandlersByChannel: Record<PageMessageChannel, (payload: unknown) => void> = {
    'newtab:open-url': handleOpenUrl,
    'newtab:start-chat': handleStartChat,
    'newtab:attach-files': handleAttachFiles,
    'newtab:attach-project': handleAttachProject,
    'newtab:remove-project': handleRemoveProject,
    'newtab:select-recent-project': handleSelectRecentProject,
    'newtab:default-browser-status-request': handleDefaultBrowserStatusRequest,
    'newtab:set-default-browser': handleSetDefaultBrowser,
    'newtab:ready': handleReady,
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
      const handler = messageHandlersByChannel[channel as PageMessageChannel]
      if (!handler) return false
      handler(payload)
      return true
    },

    async subscribe(): Promise<() => void> {
      try {
        await typed.internalPages?.refreshInfo?.()
      } catch (error: unknown) {
        console.warn('[browser-shell] refresh internal page info failed', error)
      }

      const unsubscribers = PAGE_MESSAGE_CHANNELS.map((channel) => {
        const handler = messageHandlersByChannel[channel]
        return typed.internalPages?.onMessage?.(channel, handler) ?? (() => {})
      })

      return () => {
        for (const unsubscribe of unsubscribers) unsubscribe()
      }
    },

    observeStateUrl(rawUrl: string | undefined, options?: { source?: 'navigation' | 'state' }): boolean {
      const openUrl = parseNewtabOpenUrlHashCommandUrl(rawUrl)
      const hashPrompt = parseNewtabStartChatHashCommandUrl(rawUrl)
      const prompt = parseNewtabStartChatCommandUrl(rawUrl)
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
          return true
        }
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
          return true
        }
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
