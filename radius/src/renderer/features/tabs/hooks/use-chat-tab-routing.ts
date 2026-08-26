import * as React from 'react'
import { flushSync } from 'react-dom'
import { useCurrentProfile } from '@renderer/features/profiles/hooks/use-current-profile'
import {
  useBrowserShellChatHost,
  type BrowserShellRuntimeProvider,
} from '@renderer/features/chat/host/browser-shell-chat-host'
import { enqueuePageChatMessage } from '@renderer/features/chat/host/browser-shell-queued-messages-store'
import { setBrowserShellChatContext } from '@renderer/features/chat/host/browser-shell-chat-context-registry'
import { maybeGenerateConversationTitle } from '@renderer/features/chat/services/chat-title-service'
import { debugChatSend as logChatSendDebug } from '@renderer/features/chat/debug/chat-send-debug-log'
import {
  isRuntimeProvider,
  resolveBrowserShellRuntimeSelection,
} from '@renderer/features/chat/runtime/browser-shell-runtime-providers'
import { DEFAULT_CHAT_CHROME_TITLE } from '@renderer/features/tabs/lib/browser-tab-title'
import { buildRadiusCoreChatPageUrl, parseChatPageUrl } from '@shared/chat/chat-url'
import type {
  BrowserShellBrowserViewContext,
  BrowserShellChatMode,
  BrowserShellPermissionMode,
} from '@shared/chat/contracts'
import type { BrowserShellChatConversationIndexEntry } from '@shared/chat/history-contracts'
import type {
  BrowserTabAttachmentDescriptor,
  ChatAttachment,
  ChatQuoteAttachment,
  MentionContextDescriptor,
} from '@inspector/contracts'
import {
  parsePiCodexIntelligenceLevel,
  parsePiCodexSpeed,
} from '@shared/pi/codex-runtime-settings'
import type {
  BrowserTab,
  BrowserTabNavigationMode,
  useContentViewRuntime,
} from './use-contentview-runtime'
import type { SplitDirection } from '../lib/tab-slots'

/**
 * Runtime override a caller can request when opening a chat from outside the
 * chat host (e.g. the newtab seed flow). The provider is a free-form string
 * because the request typically arrives over an IPC boundary; the host
 * re-validates it via `normalizeRuntimeProvider` before persisting.
 */
export interface ChatTabRuntimeRequest {
  provider: string
  model: string
  credentialSource?: string
  intelligenceLevel?: string
  speed?: string
  permissionMode?: BrowserShellPermissionMode
  chatMode?: BrowserShellChatMode
}

function normalizeChatTabRuntime(
  request?: ChatTabRuntimeRequest,
):
  | {
      provider: BrowserShellRuntimeProvider
      model: string
      credentialSource?: string
      intelligenceLevel: ReturnType<typeof parsePiCodexIntelligenceLevel>
      speed: ReturnType<typeof parsePiCodexSpeed>
      permissionMode?: BrowserShellPermissionMode
      chatMode?: BrowserShellChatMode
    }
  | null {
  if (!request) return null
  if (!isRuntimeProvider(request.provider)) return null
  return {
    provider: request.provider,
    model: request.model,
    ...(request.credentialSource ? { credentialSource: request.credentialSource } : {}),
    intelligenceLevel: parsePiCodexIntelligenceLevel(request.intelligenceLevel),
    speed: parsePiCodexSpeed(request.speed),
    ...(request.permissionMode ? { permissionMode: request.permissionMode } : {}),
    ...(request.chatMode ? { chatMode: request.chatMode } : {}),
  }
}

type ContentViewRuntime = ReturnType<typeof useContentViewRuntime>

export interface OpenChatSplitOptions {
  browserTabId?: number
  chatId?: string
  direction?: SplitDirection
  seedPrompt?: string
}

export interface OpenChatInCurrentTabOptions {
  browserTabId?: number
  chatId?: string
  seedPrompt?: string
  seedMentionContexts?: MentionContextDescriptor[]
  seedHtmlContent?: string
  seedImageAttachments?: ChatAttachment[]
  forceNewConversation?: boolean
  navigationMode?: BrowserTabNavigationMode
  transitionInPlace?: boolean
  runtime?: ChatTabRuntimeRequest
  initialMessage?: {
    clientMessageId: string
    text: string
    displayText: string
    htmlContent?: string
    mentionContexts?: MentionContextDescriptor[]
    imageAttachments?: ChatAttachment[]
    quoteAttachments?: ChatQuoteAttachment[]
    tabAttachments?: BrowserTabAttachmentDescriptor[]
  }
}

export interface OpenChatInNewTabOptions {
  browserTabId?: number
  chatId?: string
  seedPrompt?: string
}

export interface OpenOrFocusChatTabOptions {
  browserTabId?: number
  chatId: string
  seedPrompt?: string
  historyItem?: BrowserShellChatConversationIndexEntry
}

export interface OpenChatPanelForActiveTabOptions {
  seedPrompt?: string
}

export function useChatTabRouting(
  runtime: ContentViewRuntime,
  activeTab: BrowserTab | null,
  activeBrowserViewContext: BrowserShellBrowserViewContext | null,
) {
  const currentProfile = useCurrentProfile()
  const {
    createConversation,
    getRuntimeSelection,
    getBrowserTabExtras,
    beginConversationTurn,
    openDocked,
    openConversationForSurface,
    resolveChatContext,
    selectConversationForTab,
    setPendingSeedForBrowserTab,
    setRuntimeSelection,
    updateConversationLabel,
  } = useBrowserShellChatHost()

  const openChatSplit = React.useCallback(
    async (options: OpenChatSplitOptions = {}) => {
      if (!activeTab) return null
      const direction = options.direction ?? 'right'
      const sourceBrowserTabId = options.browserTabId ?? activeTab.tabId
      const normalizedSeed = options.seedPrompt?.trim() || null
      const extras = getBrowserTabExtras(sourceBrowserTabId)
      const request = {
        browserTabId: sourceBrowserTabId,
        profileId: currentProfile?.id ?? null,
        projectPath: extras?.projectPath,
        projectLabel: extras?.projectLabel,
        browsingSessionId: extras?.browsingSessionId,
        persistenceRootPath: extras?.persistenceRootPath,
        label: DEFAULT_CHAT_CHROME_TITLE,
      }
      const identity = openConversationForSurface({
        ...request,
        conversationId: options.chatId,
      })
      const activeChatId = parseChatPageUrl(activeTab.url)

      if (activeChatId === identity.conversation.id) {
        selectConversationForTab({
          ...request,
          browserTabId: activeTab.tabId,
          conversationId: identity.conversation.id,
        })
        if (normalizedSeed) setPendingSeedForBrowserTab(activeTab.tabId, normalizedSeed)
        return activeTab.tabId
      }

      const existingTab = runtime.browser.tabs.find((tab) => parseChatPageUrl(tab.url) === identity.conversation.id)
      if (existingTab) {
        selectConversationForTab({
          ...request,
          browserTabId: existingTab.tabId,
          conversationId: identity.conversation.id,
        })
        if (normalizedSeed) setPendingSeedForBrowserTab(existingTab.tabId, normalizedSeed)
        await runtime.splitTabWithTab(existingTab.tabId, direction)
        return existingTab.tabId
      }

      const chatUrl = buildRadiusCoreChatPageUrl(identity.conversation.id)
      const chatTabId = await runtime.createTab(chatUrl, false)
      if (chatTabId === null) return null
      selectConversationForTab({
        ...request,
        browserTabId: chatTabId,
        conversationId: identity.conversation.id,
      })
      if (normalizedSeed) setPendingSeedForBrowserTab(chatTabId, normalizedSeed)
      await runtime.splitTabWithTab(chatTabId, direction)
      return chatTabId
    },
    [
      activeTab,
      currentProfile?.id,
      getBrowserTabExtras,
      openConversationForSurface,
      runtime,
      selectConversationForTab,
      setPendingSeedForBrowserTab,
    ],
  )

  const openChatInCurrentTab = React.useCallback(
    async (options: OpenChatInCurrentTabOptions = {}) => {
      const browserTabId = options.browserTabId ?? activeTab?.tabId ?? null
      logChatSendDebug('chat-routing:open-current-request', {
        browserTabId,
        chatId: options.chatId ?? null,
        seedPromptLength: options.seedPrompt?.trim().length ?? 0,
        forceNewConversation: options.forceNewConversation === true,
        navigationMode: options.navigationMode ?? null,
        transitionInPlace: options.transitionInPlace === true,
        hasRuntime: Boolean(options.runtime),
        mentionContextCount: options.seedMentionContexts?.length ?? 0,
        imageAttachmentCount: options.seedImageAttachments?.length ?? 0,
      })
      if (browserTabId === null) {
        logChatSendDebug('chat-routing:open-current-missing-tab')
        return null
      }

      const normalizedSeed = options.seedPrompt?.trim() || null
      const extras = getBrowserTabExtras(browserTabId)
      const request = {
        browserTabId,
        profileId: currentProfile?.id ?? null,
        projectPath: extras?.projectPath,
        projectLabel: extras?.projectLabel,
        browsingSessionId: extras?.browsingSessionId,
        persistenceRootPath: extras?.persistenceRootPath,
        label: DEFAULT_CHAT_CHROME_TITLE,
      }
      let identity: ReturnType<typeof createConversation> | null = null

      const commitConversationSelection = () => {
        identity = options.forceNewConversation && !options.chatId
          ? createConversation(request)
          : openConversationForSurface({
              ...request,
              conversationId: options.chatId,
            })
        selectConversationForTab({
          ...request,
          conversationId: identity.conversation.id,
        })
        const runtimeSelection = normalizeChatTabRuntime(options.runtime)
        if (options.initialMessage) {
          beginConversationTurn(
            identity.scopeId,
            identity.conversation.id,
            resolveBrowserShellRuntimeSelection({
              patch: {
                ...getRuntimeSelection(identity.conversation.id),
                ...runtimeSelection,
              },
            }),
          )
        } else if (runtimeSelection) {
          setRuntimeSelection(identity.conversation.id, runtimeSelection)
        }
        if (normalizedSeed && !options.initialMessage) {
          setPendingSeedForBrowserTab(
            browserTabId,
            normalizedSeed,
            options.seedMentionContexts,
            options.seedHtmlContent,
            options.seedImageAttachments,
          )
        } else if (options.initialMessage) {
          setPendingSeedForBrowserTab(browserTabId, null)
        }
      }

      // Same-document Radius Core chat navigation dispatches route replacement
      // inside the mounted page. Commit the binding/runtime first; modern start
      // messages are then enqueued before navigation, while legacy callers keep
      // the pending-seed path.
      if (options.transitionInPlace || options.initialMessage) {
        flushSync(commitConversationSelection)
      } else {
        commitConversationSelection()
      }

      if (!identity) return null
      const initialMessage = options.initialMessage
      if (initialMessage) {
        const context = resolveChatContext(identity)
        // resolveChatContext is total for a non-null identity. Do not downgrade
        // modern starts to the legacy seed path: that representation cannot
        // preserve the stable client ID, display text, or tab attachments.
        if (!context) {
          throw new Error('Chat context invariant failed for initial message')
        }
        // The host-owned queue drains idle conversations immediately. Publish
        // context before enqueue so the transport can resolve this brand-new
        // session without waiting for the routed page's ready handshake.
        setBrowserShellChatContext(
          context.identity.scopeId,
          context.identity.sessionId,
          context,
        )
        enqueuePageChatMessage(context, initialMessage)
        void maybeGenerateConversationTitle({
          conversationId: identity.conversation.id,
          currentLabel: identity.conversation.label,
          context,
          userMessage: initialMessage.text,
          onTitle: (title) => {
            updateConversationLabel(identity.scopeId, identity.conversation.id, title, {
              source: 'radius-generated',
              replacePolicy: 'if-generic',
            })
          },
        })
        logChatSendDebug('chat-routing:initial-message-enqueued', {
          browserTabId,
          chatId: identity.conversation.id,
          clientMessageId: initialMessage.clientMessageId,
          textLength: initialMessage.text.length,
        })
      }
      const chatUrl = buildRadiusCoreChatPageUrl(identity.conversation.id)
      logChatSendDebug('chat-routing:conversation-selected', {
        browserTabId,
        chatId: identity.conversation.id,
        scopeId: identity.scopeId,
        sessionId: identity.sessionId,
        url: chatUrl,
        hasSeed: Boolean(normalizedSeed),
      })

      const loadedUrl = options.transitionInPlace
        ? await runtime.replaceAddressInPlace(chatUrl, {
            tabId: browserTabId,
            chatId: identity.conversation.id,
          })
        : await runtime.loadAddress(chatUrl, {
            tabId: browserTabId,
            navigationMode: options.navigationMode ?? 'push',
          })
      logChatSendDebug('chat-routing:open-current-navigation-complete', {
        browserTabId,
        chatId: identity.conversation.id,
        loadedUrl,
        transitionInPlace: options.transitionInPlace === true,
      })
      if (!loadedUrl) return null
      return browserTabId
    },
    [
      activeTab,
      createConversation,
      currentProfile?.id,
      getBrowserTabExtras,
      openConversationForSurface,
      resolveChatContext,
      runtime,
      selectConversationForTab,
      setPendingSeedForBrowserTab,
      setRuntimeSelection,
      beginConversationTurn,
      getRuntimeSelection,
      updateConversationLabel,
    ],
  )

  const startChatInCurrentTab = React.useCallback(
    (options: OpenChatInCurrentTabOptions) => openChatInCurrentTab({
      ...options,
      forceNewConversation: true,
      transitionInPlace: true,
    }),
    [openChatInCurrentTab],
  )

  const openChatInNewTab = React.useCallback(
    async (options: OpenChatInNewTabOptions = {}) => {
      const sourceTabId = options.browserTabId ?? activeTab?.tabId ?? null
      if (sourceTabId === null) return null

      const normalizedSeed = options.seedPrompt?.trim() || null
      const extras = getBrowserTabExtras(sourceTabId)
      const request = {
        browserTabId: sourceTabId,
        profileId: currentProfile?.id ?? null,
        projectPath: extras?.projectPath,
        projectLabel: extras?.projectLabel,
        browsingSessionId: extras?.browsingSessionId,
        persistenceRootPath: extras?.persistenceRootPath,
        label: DEFAULT_CHAT_CHROME_TITLE,
      }
      const identity = openConversationForSurface({
        ...request,
        conversationId: options.chatId,
      })
      const chatUrl = buildRadiusCoreChatPageUrl(identity.conversation.id)
      const chatTabId = await runtime.createTab(chatUrl)
      if (chatTabId === null) return null

      selectConversationForTab({
        ...request,
        browserTabId: chatTabId,
        conversationId: identity.conversation.id,
      })
      if (normalizedSeed) {
        setPendingSeedForBrowserTab(chatTabId, normalizedSeed)
      }
      return chatTabId
    },
    [
      activeTab,
      currentProfile?.id,
      getBrowserTabExtras,
      openConversationForSurface,
      runtime,
      selectConversationForTab,
      setPendingSeedForBrowserTab,
    ],
  )

  const openOrFocusChatTab = React.useCallback(
    async (options: OpenOrFocusChatTabOptions) => {
      const normalizedChatId = options.chatId.trim()
      if (!normalizedChatId) return null

      const sourceTabId = options.browserTabId ?? activeTab?.tabId ?? null
      if (sourceTabId === null) return null

      const normalizedSeed = options.seedPrompt?.trim() || null
      const extras = getBrowserTabExtras(sourceTabId)
      const historyItem = options.historyItem?.conversationId === normalizedChatId
        ? options.historyItem
        : undefined
      const historyProjectPath = historyItem?.workspaceKind === 'project'
        ? historyItem.projectPath
        : undefined
      const historyProjectLabel = historyItem?.workspaceKind === 'project'
        ? historyItem.projectLabel
        : undefined
      const request = {
        browserTabId: sourceTabId,
        profileId: historyItem?.profileId ?? currentProfile?.id ?? null,
        projectPath: historyItem ? historyProjectPath : extras?.projectPath,
        projectLabel: historyItem ? historyProjectLabel : extras?.projectLabel,
        browsingSessionId: extras?.browsingSessionId,
        persistenceRootPath: historyItem?.persistenceRootPath ?? extras?.persistenceRootPath,
        label: historyItem?.label?.trim() || DEFAULT_CHAT_CHROME_TITLE,
      }
      const identity = openConversationForSurface({
        ...request,
        conversationId: normalizedChatId,
      })
      const existingTab = runtime.browser.tabs.find((tab) => parseChatPageUrl(tab.url) === identity.conversation.id)
      if (existingTab) {
        selectConversationForTab({
          ...request,
          browserTabId: existingTab.tabId,
          conversationId: identity.conversation.id,
        })
        if (normalizedSeed) {
          setPendingSeedForBrowserTab(existingTab.tabId, normalizedSeed)
        }
        await runtime.switchTab(existingTab.tabId)
        return existingTab.tabId
      }

      const chatUrl = buildRadiusCoreChatPageUrl(identity.conversation.id)
      const chatTabId = await runtime.createTab(chatUrl)
      if (chatTabId === null) return null

      selectConversationForTab({
        ...request,
        browserTabId: chatTabId,
        conversationId: identity.conversation.id,
      })
      if (normalizedSeed) {
        setPendingSeedForBrowserTab(chatTabId, normalizedSeed)
      }
      return chatTabId
    },
    [
      activeTab,
      currentProfile?.id,
      getBrowserTabExtras,
      openConversationForSurface,
      runtime,
      selectConversationForTab,
      setPendingSeedForBrowserTab,
    ],
  )

  const openChatPanelForActiveTab = React.useCallback(
    async (options: OpenChatPanelForActiveTabOptions = {}) => {
      if (!activeTab) return null
      openDocked(options.seedPrompt, activeTab.tabId, activeBrowserViewContext)
      return activeTab.tabId
    },
    [activeBrowserViewContext, activeTab, openDocked],
  )

  return {
    openChatSplit,
    openChatInCurrentTab,
    startChatInCurrentTab,
    openChatInNewTab,
    openOrFocusChatTab,
    openChatPanelForActiveTab,
  }
}
