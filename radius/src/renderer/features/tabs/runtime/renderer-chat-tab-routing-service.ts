import type {
  BrowserTabAttachmentDescriptor,
  ChatAttachment,
  ChatQuoteAttachment,
  MentionContextDescriptor,
} from '@inspector/contracts'
import { debugChatSend } from '@renderer/features/chat/debug/chat-send-debug-log'
import {
  setBrowserShellChatContext,
} from '@renderer/features/chat/host/browser-shell-chat-context-registry'
import {
  rendererChatContextService,
  type BrowserShellChatContext,
} from '@renderer/features/chat/host/renderer-chat-context-service'
import {
  rendererChatConversationService,
  type RendererChatConversationService,
} from '@renderer/features/chat/host/renderer-chat-conversation-service'
import {
  rendererChatRuntimeService,
  type RendererChatRuntimeService,
} from '@renderer/features/chat/host/renderer-chat-runtime-service'
import { isRuntimeProvider } from '@renderer/features/chat/runtime/browser-shell-runtime-provider-data'
import {
  resolveBrowserShellRuntimeSelection,
} from '@renderer/features/chat/runtime/browser-shell-runtime-selection'
import {
  maybeGenerateConversationTitle,
  type MaybeGenerateConversationTitleOptions,
} from '@renderer/features/chat/services/chat-title-service'
import {
  rendererProfilesStore,
  type RendererProfilesStore,
} from '@renderer/features/profiles/state/renderer-profiles-store'
import type { NativeBrowserShellTabsSource } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import {
  subscribeToNewtabStartChat,
  type NewtabStartChatRequest,
} from '@renderer/features/tabs/internal-pages/newtab-events'
import { DEFAULT_CHAT_CHROME_TITLE } from '@renderer/features/tabs/lib/browser-tab-title'
import type { SplitDirection } from '@renderer/features/tabs/lib/tab-slots'
import { browserViewContextFromTabSlots } from './renderer-chat-browser-state-service'
import type { ActiveConversationIdentity } from '@renderer/features/chat/context/chat-conversations-state'
import type {
  BrowserShellChatMode,
  BrowserShellPermissionMode,
  BrowserShellRuntimeProvider,
} from '@shared/chat/contracts'
import type { BrowserShellChatConversationIndexEntry } from '@shared/chat/history-contracts'
import {
  parsePiCodexIntelligenceLevel,
  parsePiCodexSpeed,
} from '@shared/pi/codex-runtime-settings'
import { buildRadiusCoreChatPageUrl, parseChatPageUrl } from '@shared/chat/chat-url'

export interface ChatTabRuntimeRequest {
  provider: string
  model: string
  credentialSource?: string
  intelligenceLevel?: string
  speed?: string
  permissionMode?: BrowserShellPermissionMode
  chatMode?: BrowserShellChatMode
}

export interface OpenChatInCurrentTabOptions {
  browserTabId?: number
  chatId?: string
  seedPrompt?: string
  seedMentionContexts?: MentionContextDescriptor[]
  seedHtmlContent?: string
  seedImageAttachments?: ChatAttachment[]
  forceNewConversation?: boolean
  navigationMode?: 'push' | 'replace'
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

export interface OpenChatSplitOptions extends OpenChatInNewTabOptions {
  direction?: SplitDirection
}

export interface OpenChatPanelForActiveTabOptions {
  seedPrompt?: string
}

export interface OpenOrFocusChatTabOptions {
  browserTabId?: number
  chatId: string
  seedPrompt?: string
  historyItem?: BrowserShellChatConversationIndexEntry
}

type ChatTabRoutingSource = Pick<NativeBrowserShellTabsSource, 'getSnapshot'>

type ChatTabRoutingConversations = Pick<
  RendererChatConversationService,
  | 'createConversation'
  | 'getBrowserTabExtras'
  | 'openConversationForSurface'
  | 'openDocked'
  | 'selectConversationForTab'
  | 'setPendingSeedForBrowserTab'
  | 'updateConversationLabel'
>

type ChatTabRoutingRuntime = Pick<
  RendererChatRuntimeService,
  'beginConversationTurn' | 'getRuntimeSelection' | 'setRuntimeSelection'
>

export interface RendererNewtabStartChatEvents {
  available: () => boolean
  subscribeOpenChatFromHistory: (
    listener: (item: BrowserShellChatConversationIndexEntry) => void,
  ) => () => void
  subscribeStartChat: (listener: (request: NewtabStartChatRequest) => void) => () => void
}

export interface RendererChatTabRoutingEffects {
  enqueueMessage: (
    context: BrowserShellChatContext,
    message: NonNullable<OpenChatInCurrentTabOptions['initialMessage']>,
  ) => unknown | Promise<unknown>
  generateTitle: (options: MaybeGenerateConversationTitleOptions) => Promise<void>
  publishContext: (
    scopeId: string,
    sessionId: string,
    context: BrowserShellChatContext,
  ) => void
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
  if (!request || !isRuntimeProvider(request.provider)) return null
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

function optionsFromNewtabRequest(
  request: NewtabStartChatRequest,
): OpenChatInCurrentTabOptions {
  const {
    prompt,
    browserTabId,
    navigationMode,
    runtime,
    mentionContexts,
    htmlContent,
    imageAttachments,
    clientMessageId,
    displayText,
    quoteAttachments,
    tabAttachments,
  } = request
  return {
    browserTabId,
    navigationMode,
    runtime,
    forceNewConversation: true,
    transitionInPlace: true,
    ...(clientMessageId
      ? {
          initialMessage: {
            clientMessageId,
            text: prompt,
            displayText: displayText?.trim() || prompt,
            htmlContent,
            mentionContexts,
            imageAttachments,
            quoteAttachments,
            tabAttachments,
          },
        }
      : {
          seedPrompt: prompt,
          seedMentionContexts: mentionContexts,
          seedHtmlContent: htmlContent,
          seedImageAttachments: imageAttachments,
        }),
  }
}

/**
 * Window-lifetime chat-page routing transaction.
 *
 * The service joins the Electron-owned target tab to the renderer-owned chat
 * conversation/runtime stores, then navigates that exact tab. It deliberately
 * does not own a second tab or conversation model and does not mutate sidechat
 * surface bindings.
 */
export class RendererChatTabRoutingService {
  private owner: object | null = null
  private source: ChatTabRoutingSource | null = null
  private unsubscribeEvents: Array<() => void> = []

  constructor(
    private readonly profiles: Pick<RendererProfilesStore, 'getSnapshot'> = rendererProfilesStore,
    private readonly conversations: ChatTabRoutingConversations = rendererChatConversationService,
    private readonly runtime: ChatTabRoutingRuntime = rendererChatRuntimeService,
    private readonly context: Pick<typeof rendererChatContextService, 'resolveChatContext'> =
      rendererChatContextService,
    private readonly events: RendererNewtabStartChatEvents = {
      available: () => typeof window !== 'undefined',
      subscribeOpenChatFromHistory: (listener) => {
        const subscribe = window.browserShell?.onOpenChatFromHistory
        return typeof subscribe === 'function' ? subscribe(listener) : () => {}
      },
      subscribeStartChat: subscribeToNewtabStartChat,
    },
    private readonly effects: RendererChatTabRoutingEffects = {
      enqueueMessage: async (context, message) => {
        const { enqueuePageChatMessage } = await import(
          '@renderer/features/chat/host/browser-shell-queued-messages-store'
        )
        return enqueuePageChatMessage(context, message)
      },
      generateTitle: maybeGenerateConversationTitle,
      publishContext: setBrowserShellChatContext,
    },
  ) {}

  bind(owner: object, source: ChatTabRoutingSource): void {
    if (this.owner !== owner || this.source !== source) this.stop()
    this.owner = owner
    this.source = source
    if (this.unsubscribeEvents.length === 0 && this.events.available()) {
      this.unsubscribeEvents = [
        this.events.subscribeStartChat(this.handleNewtabStartChat),
        this.events.subscribeOpenChatFromHistory(this.handleOpenChatFromHistory),
      ]
    }
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.stop()
    return true
  }

  readonly startChatInCurrentTab = (
    options: OpenChatInCurrentTabOptions,
  ): Promise<number | null> => this.openChatInCurrentTab({
    ...options,
    forceNewConversation: true,
    transitionInPlace: true,
  })

  readonly openChatInCurrentTab = async (
    options: OpenChatInCurrentTabOptions = {},
  ): Promise<number | null> => {
    const source = this.source
    const snapshot = source?.getSnapshot()
    const browserTabId = options.browserTabId ?? snapshot?.activeTabId ?? null
    debugChatSend('chat-routing:open-current-request', {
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
    if (
      !source ||
      !snapshot ||
      browserTabId === null ||
      !snapshot.tabs.some((tab) => tab.tabId === browserTabId)
    ) {
      debugChatSend('chat-routing:open-current-missing-tab', { browserTabId })
      return null
    }

    const normalizedSeed = options.seedPrompt?.trim() || null
    const extras = this.conversations.getBrowserTabExtras(browserTabId)
    const request = {
      browserTabId,
      profileId: this.profiles.getSnapshot().currentProfile?.id ?? null,
      projectPath: extras?.projectPath,
      projectLabel: extras?.projectLabel,
      browsingSessionId: extras?.browsingSessionId,
      persistenceRootPath: extras?.persistenceRootPath,
      label: DEFAULT_CHAT_CHROME_TITLE,
    }
    const identity = options.forceNewConversation && !options.chatId
      ? this.conversations.createConversation(request)
      : this.conversations.openConversationForSurface({
          ...request,
          conversationId: options.chatId,
        })
    this.conversations.selectConversationForTab({
      ...request,
      conversationId: identity.conversation.id,
    })

    const runtimeSelection = normalizeChatTabRuntime(options.runtime)
    if (options.initialMessage) {
      this.runtime.beginConversationTurn(
        identity.scopeId,
        identity.conversation.id,
        resolveBrowserShellRuntimeSelection({
          patch: {
            ...this.runtime.getRuntimeSelection(identity.conversation.id),
            ...runtimeSelection,
          },
        }),
      )
    } else if (runtimeSelection) {
      this.runtime.setRuntimeSelection(identity.conversation.id, runtimeSelection)
    }

    if (normalizedSeed && !options.initialMessage) {
      this.conversations.setPendingSeedForBrowserTab(
        browserTabId,
        normalizedSeed,
        options.seedMentionContexts,
        options.seedHtmlContent,
        options.seedImageAttachments,
      )
    } else if (options.initialMessage) {
      this.conversations.setPendingSeedForBrowserTab(browserTabId, null)
      await this.enqueueInitialMessage(browserTabId, identity, options.initialMessage)
    }

    const chatUrl = buildRadiusCoreChatPageUrl(identity.conversation.id)
    debugChatSend('chat-routing:conversation-selected', {
      browserTabId,
      chatId: identity.conversation.id,
      scopeId: identity.scopeId,
      sessionId: identity.conversation.id,
      url: chatUrl,
      hasSeed: Boolean(normalizedSeed),
    })
    const loadedUrl = options.transitionInPlace
      ? await snapshot.replaceAddressInPlace(chatUrl, {
          tabId: browserTabId,
          chatId: identity.conversation.id,
        })
      : await snapshot.loadAddress(chatUrl, {
          tabId: browserTabId,
          navigationMode: options.navigationMode ?? 'push',
        })
    debugChatSend('chat-routing:open-current-navigation-complete', {
      browserTabId,
      chatId: identity.conversation.id,
      loadedUrl,
      transitionInPlace: options.transitionInPlace === true,
    })
    return loadedUrl ? browserTabId : null
  }

  readonly openOrFocusChatTab = async (
    options: OpenOrFocusChatTabOptions,
  ): Promise<number | null> => {
    const normalizedChatId = options.chatId.trim()
    const snapshot = this.source?.getSnapshot()
    const sourceTabId = options.browserTabId ?? snapshot?.activeTabId ?? null
    if (
      !normalizedChatId ||
      !snapshot ||
      sourceTabId === null ||
      !snapshot.tabs.some((tab) => tab.tabId === sourceTabId)
    ) return null

    const normalizedSeed = options.seedPrompt?.trim() || null
    const extras = this.conversations.getBrowserTabExtras(sourceTabId)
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
      profileId: historyItem?.profileId
        ?? this.profiles.getSnapshot().currentProfile?.id
        ?? null,
      projectPath: historyItem ? historyProjectPath : extras?.projectPath,
      projectLabel: historyItem ? historyProjectLabel : extras?.projectLabel,
      browsingSessionId: extras?.browsingSessionId,
      persistenceRootPath: historyItem?.persistenceRootPath ?? extras?.persistenceRootPath,
      label: historyItem?.label?.trim() || DEFAULT_CHAT_CHROME_TITLE,
    }
    const identity = this.conversations.openConversationForSurface({
      ...request,
      conversationId: normalizedChatId,
    })
    const existingTab = snapshot.tabs.find(
      (tab) => parseChatPageUrl(tab.url) === identity.conversation.id,
    )
    if (existingTab) {
      this.conversations.selectConversationForTab({
        ...request,
        browserTabId: existingTab.tabId,
        conversationId: identity.conversation.id,
      })
      if (normalizedSeed) {
        this.conversations.setPendingSeedForBrowserTab(existingTab.tabId, normalizedSeed)
      }
      await snapshot.setActiveTab(existingTab.tabId)
      return existingTab.tabId
    }

    const chatTabId = await snapshot.addTab(
      buildRadiusCoreChatPageUrl(identity.conversation.id),
      true,
    )
    if (chatTabId === null) return null
    this.conversations.selectConversationForTab({
      ...request,
      browserTabId: chatTabId,
      conversationId: identity.conversation.id,
    })
    if (normalizedSeed) {
      this.conversations.setPendingSeedForBrowserTab(chatTabId, normalizedSeed)
    }
    return chatTabId
  }

  readonly openChatInNewTab = async (
    options: OpenChatInNewTabOptions = {},
  ): Promise<number | null> => {
    const snapshot = this.source?.getSnapshot()
    const sourceTabId = options.browserTabId ?? snapshot?.activeTabId ?? null
    if (
      !snapshot ||
      sourceTabId === null ||
      !snapshot.tabs.some((tab) => tab.tabId === sourceTabId)
    ) return null

    const normalizedSeed = options.seedPrompt?.trim() || null
    const extras = this.conversations.getBrowserTabExtras(sourceTabId)
    const request = {
      browserTabId: sourceTabId,
      profileId: this.profiles.getSnapshot().currentProfile?.id ?? null,
      projectPath: extras?.projectPath,
      projectLabel: extras?.projectLabel,
      browsingSessionId: extras?.browsingSessionId,
      persistenceRootPath: extras?.persistenceRootPath,
      label: DEFAULT_CHAT_CHROME_TITLE,
    }
    const identity = this.conversations.openConversationForSurface({
      ...request,
      conversationId: options.chatId,
    })
    const chatTabId = await snapshot.addTab(
      buildRadiusCoreChatPageUrl(identity.conversation.id),
      true,
    )
    if (chatTabId === null) return null
    this.conversations.selectConversationForTab({
      ...request,
      browserTabId: chatTabId,
      conversationId: identity.conversation.id,
    })
    if (normalizedSeed) {
      this.conversations.setPendingSeedForBrowserTab(chatTabId, normalizedSeed)
    }
    return chatTabId
  }

  readonly openChatSplit = async (
    options: OpenChatSplitOptions = {},
  ): Promise<number | null> => {
    const snapshot = this.source?.getSnapshot()
    const activeTabId = snapshot?.activeTabId ?? null
    const sourceBrowserTabId = options.browserTabId ?? activeTabId
    if (
      !snapshot ||
      activeTabId === null ||
      sourceBrowserTabId === null ||
      !snapshot.tabs.some((tab) => tab.tabId === sourceBrowserTabId)
    ) return null

    const direction = options.direction ?? 'right'
    const normalizedSeed = options.seedPrompt?.trim() || null
    const extras = this.conversations.getBrowserTabExtras(sourceBrowserTabId)
    const request = {
      browserTabId: sourceBrowserTabId,
      profileId: this.profiles.getSnapshot().currentProfile?.id ?? null,
      projectPath: extras?.projectPath,
      projectLabel: extras?.projectLabel,
      browsingSessionId: extras?.browsingSessionId,
      persistenceRootPath: extras?.persistenceRootPath,
      label: DEFAULT_CHAT_CHROME_TITLE,
    }
    const identity = this.conversations.openConversationForSurface({
      ...request,
      conversationId: options.chatId,
    })
    const activeChatId = parseChatPageUrl(
      snapshot.tabs.find((tab) => tab.tabId === activeTabId)?.url ?? '',
    )
    if (activeChatId === identity.conversation.id) {
      this.conversations.selectConversationForTab({
        ...request,
        browserTabId: activeTabId,
        conversationId: identity.conversation.id,
      })
      if (normalizedSeed) {
        this.conversations.setPendingSeedForBrowserTab(activeTabId, normalizedSeed)
      }
      return activeTabId
    }

    const existingTab = snapshot.tabs.find(
      (tab) => parseChatPageUrl(tab.url) === identity.conversation.id,
    )
    if (existingTab) {
      this.conversations.selectConversationForTab({
        ...request,
        browserTabId: existingTab.tabId,
        conversationId: identity.conversation.id,
      })
      if (normalizedSeed) {
        this.conversations.setPendingSeedForBrowserTab(existingTab.tabId, normalizedSeed)
      }
      await snapshot.splitTabWithTab(existingTab.tabId, direction)
      return existingTab.tabId
    }

    const chatTabId = await snapshot.addTab(
      buildRadiusCoreChatPageUrl(identity.conversation.id),
      false,
    )
    if (chatTabId === null) return null
    this.conversations.selectConversationForTab({
      ...request,
      browserTabId: chatTabId,
      conversationId: identity.conversation.id,
    })
    if (normalizedSeed) {
      this.conversations.setPendingSeedForBrowserTab(chatTabId, normalizedSeed)
    }
    await snapshot.splitTabWithTab(chatTabId, direction)
    return chatTabId
  }

  readonly openChatPanelForActiveTab = async (
    options: OpenChatPanelForActiveTabOptions = {},
  ): Promise<number | null> => {
    const snapshot = this.source?.getSnapshot()
    const activeTabId = snapshot?.activeTabId
      ?? snapshot?.tabs.find((tab) => tab.active)?.tabId
      ?? null
    if (
      !snapshot ||
      activeTabId === null ||
      !snapshot.tabs.some((tab) => tab.tabId === activeTabId)
    ) return null
    const browserViewContext = browserViewContextFromTabSlots(
      snapshot.tabSlots,
      activeTabId,
      snapshot.splitLayout.focusedCellId,
    )
    this.conversations.openDocked(options.seedPrompt, activeTabId, browserViewContext)
    return activeTabId
  }

  private readonly handleNewtabStartChat = (request: NewtabStartChatRequest): void => {
    debugChatSend('newtab-subscription:open-chat-in-current-tab', {
      browserTabId: request.browserTabId,
      promptLength: request.prompt.length,
      navigationMode: request.navigationMode ?? null,
      hasRuntime: Boolean(request.runtime),
      mentionContextCount: request.mentionContexts?.length ?? 0,
      imageAttachmentCount: request.imageAttachments?.length ?? 0,
      hasHtmlContent: Boolean(request.htmlContent),
      clientMessageId: request.clientMessageId ?? null,
    })
    void this.openChatInCurrentTab(optionsFromNewtabRequest(request))
  }

  private readonly handleOpenChatFromHistory = (
    historyItem: BrowserShellChatConversationIndexEntry,
  ): void => {
    void this.openOrFocusChatTab({
      chatId: historyItem.conversationId,
      historyItem,
    })
  }

  private async enqueueInitialMessage(
    browserTabId: number,
    identity: ActiveConversationIdentity,
    initialMessage: NonNullable<OpenChatInCurrentTabOptions['initialMessage']>,
  ): Promise<void> {
    const context = this.context.resolveChatContext(identity)
    if (!context) throw new Error('Chat context invariant failed for initial message')
    this.effects.publishContext(context.identity.scopeId, context.identity.sessionId, context)
    await this.effects.enqueueMessage(context, initialMessage)
    void this.effects.generateTitle({
      conversationId: identity.conversation.id,
      currentLabel: identity.conversation.label,
      context,
      userMessage: initialMessage.text,
      onTitle: (title) => {
        this.conversations.updateConversationLabel(
          identity.scopeId,
          identity.conversation.id,
          title,
          { source: 'radius-generated', replacePolicy: 'if-generic' },
        )
      },
    })
    debugChatSend('chat-routing:initial-message-enqueued', {
      browserTabId,
      chatId: identity.conversation.id,
      clientMessageId: initialMessage.clientMessageId,
      textLength: initialMessage.text.length,
    })
  }

  private stop(): void {
    for (const unsubscribe of this.unsubscribeEvents.splice(0)) unsubscribe()
    this.owner = null
    this.source = null
  }
}

export const rendererChatTabRoutingService = new RendererChatTabRoutingService()
