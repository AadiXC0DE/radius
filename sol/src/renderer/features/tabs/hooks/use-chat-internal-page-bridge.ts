import * as React from 'react'
import type { ChatMessage, MentionContextDescriptor } from '@inspector/contracts'
import type { StreamingSessionState } from '@inspector/chat-core'
import type {
  ChatPageCommand,
  ChatPageConversationSnapshot,
  ChatPageSeedSnapshot,
  ChatPageSnapshot,
} from '@shared/internal-pages/contracts/chat'
import { useCurrentProfile } from '@renderer/features/profiles/hooks/use-current-profile'
import { useBrowserShellChatHost } from '@renderer/features/chat/host/browser-shell-chat-host'
import type { ActiveConversationIdentity } from '@renderer/features/chat/context/chat-conversations-state'
import { setBrowserShellChatContext } from '@renderer/features/chat/host/browser-shell-chat-context-registry'
import { BrowserShellStreamingSessionService } from '@renderer/features/chat/host/browser-shell-streaming-session'
import { browserShellSolTurnStore } from '@renderer/features/chat/host/browser-shell-sol-turn-store'
import { browserShellChatPersistence } from '@renderer/features/chat/transport/browser-shell-chat-persistence'
import { getBrowserTabChromeTitle } from '@renderer/features/tabs/lib/browser-tab-title'
import { resolveProfileColor } from '@shared/profiles/palette'
import {
  postProfileStateToInternalPage,
  type InternalPageProfileStatePayload,
  type ProfileStateWebContents,
} from '@renderer/features/tabs/hooks/use-profile-color-bridge'
import { useAppearance } from '@renderer/shared/hooks/use-appearance'
import { subscribeToNewtabReady } from '@renderer/features/tabs/internal-pages/newtab-events'
import type { BrowserTab } from './use-contentview-runtime'
import type { WebContentsHandle } from '../runtime/tab-manager'

type InternalPageMessagePayload = Record<string, unknown>

type InternalPageThemeWebContents = WebContentsHandle & {
  internalPages?: {
    postMessage?: (channel: string, payload?: unknown) => void
    send?: (channel: string, payload?: unknown) => void
  }
  sendToInternalPage?: (channel: string, payload?: unknown) => void
}

function postThemeToInternalPage(
  wc: InternalPageThemeWebContents | null,
  theme: 'light' | 'dark',
): void {
  if (!wc) return
  const payload = { theme }
  wc.internalPages?.postMessage?.('theme:changed', payload)
  wc.internalPages?.send?.('theme:changed', payload)
  wc.sendToInternalPage?.('theme:changed', payload)
}

function postAppearanceStateToInternalPage(
  wc: (InternalPageThemeWebContents & ProfileStateWebContents) | null,
  theme: 'light' | 'dark',
  profilePayload: InternalPageProfileStatePayload,
): void {
  postThemeToInternalPage(wc, theme)
  postProfileStateToInternalPage(wc, profilePayload)
}

function toMessagePayload(payload: unknown): InternalPageMessagePayload {
  return payload !== null && typeof payload === 'object' ? payload as InternalPageMessagePayload : {}
}

function toChatPageCommand(payload: unknown): ChatPageCommand | null {
  const message = toMessagePayload(payload)
  const type = typeof message.type === 'string' ? message.type : ''
  if (type === 'ready') {
    return {
      type,
      chatId: typeof message.chatId === 'string' ? message.chatId : null,
    }
  }
  if (type === 'open-side-panel' && typeof message.chatId === 'string') {
    return {
      type,
      chatId: message.chatId,
    }
  }
  if ((type === 'send' || type === 'steer') && typeof message.chatId === 'string') {
    const text = typeof message.text === 'string' ? message.text : ''
    if (!text.trim()) return null
    return {
      type,
      chatId: message.chatId,
      ...(typeof message.clientMessageId === 'string' ? { clientMessageId: message.clientMessageId } : {}),
      text,
      ...(typeof message.htmlContent === 'string' ? { htmlContent: message.htmlContent } : {}),
      ...(Array.isArray(message.mentionContexts)
        ? { mentionContexts: message.mentionContexts as MentionContextDescriptor[] }
        : {}),
    }
  }
  if (
    (type === 'cancel' || type === 'continue' || type === 'pick-files' || type === 'set-draft' || type === 'update-runtime') &&
    typeof message.chatId === 'string'
  ) {
    if (type === 'set-draft') {
      return { type, chatId: message.chatId, value: typeof message.value === 'string' ? message.value : '' }
    }
    if (type === 'update-runtime') {
      const runtime = toMessagePayload(message.runtime)
      return { type, chatId: message.chatId, runtime }
    }
    return { type, chatId: message.chatId }
  }
  if (type === 'open-settings') {
    return {
      type,
      ...(typeof message.section === 'string' ? { section: message.section } : {}),
    }
  }
  return null
}

type ActiveChatIdentity = NonNullable<ReturnType<typeof useBrowserShellChatHost>['activeConversation']>

function toConversationSnapshot(identity: ActiveChatIdentity): ChatPageConversationSnapshot {
  const { conversation } = identity
  return {
    id: conversation.id,
    scopeId: identity.scopeId,
    browserTabId: identity.browserTabId,
    label: conversation.label,
    createdAt: conversation.createdAt,
    lastUsedAt: conversation.lastUsedAt,
    ...(conversation.lastMessageAt ? { lastMessageAt: conversation.lastMessageAt } : {}),
    ...(conversation.projectId ? { projectId: conversation.projectId } : {}),
    ...(conversation.workspace
      ? {
          workspace: {
            kind: conversation.workspace.kind,
            ...(conversation.workspace.cwdPath ? { cwdPath: conversation.workspace.cwdPath } : {}),
            ...(conversation.workspace.kind === 'project' ? { projectId: conversation.workspace.projectId } : {}),
            ...(conversation.workspace.kind === 'scratch' ? { scratchId: conversation.workspace.scratchId } : {}),
          },
        }
      : {}),
  }
}

export function useChatInternalPageBridge({
  activeTab,
  activeWebContents,
  openChatInCurrentTab,
  openChatSplit,
}: {
  activeTab: BrowserTab | null
  activeWebContents: WebContentsHandle | null
  openChatInCurrentTab: (options?: { browserTabId?: number; navigationMode?: 'push' | 'replace' }) => Promise<number | null>
  openChatSplit: (options?: { chatId?: string }) => Promise<number | null>
}) {
  const currentProfile = useCurrentProfile()
  const privateBrowsing = currentProfile?.offTheRecord === true
  const { effectiveTheme } = useAppearance({
    forceTheme: privateBrowsing ? 'dark' : undefined,
  })
  const profileColor = React.useMemo(
    () => resolveProfileColor(currentProfile),
    [currentProfile],
  )
  const profilePayload = React.useMemo<InternalPageProfileStatePayload>(() => ({
    profileId: currentProfile?.id ?? '',
    colorId: profileColor.id,
    colorHex: profileColor.hex,
    offTheRecord: privateBrowsing,
  }), [
    currentProfile?.id,
    privateBrowsing,
    profileColor.hex,
    profileColor.id,
  ])
  const {
    conversationFaviconStatusById,
    resolveChatContext,
    selectConversationForTab,
    setRuntimeSelection,
    updateConversationInputState,
  } = useBrowserShellChatHost()

  React.useEffect(() => {
    const wc = activeWebContents as (InternalPageThemeWebContents & ProfileStateWebContents) | null
    postAppearanceStateToInternalPage(wc, effectiveTheme, profilePayload)
  }, [activeWebContents, effectiveTheme, profilePayload])

  React.useEffect(() => {
    const unsubscribe = subscribeToNewtabReady(({ browserTabId }) => {
      const wc = activeWebContents as (InternalPageThemeWebContents & ProfileStateWebContents) | null
      if (!wc || wc.id !== browserTabId) return
      postAppearanceStateToInternalPage(wc, effectiveTheme, profilePayload)
    })
    return unsubscribe
  }, [activeWebContents, effectiveTheme, profilePayload])

  React.useEffect(() => {
    const wc = activeWebContents as
      | (WebContentsHandle & {
          internalPages?: {
            onMessage?: (channel: string, handler: (payload: unknown) => void) => () => void
            postMessage?: (channel: string, payload?: unknown) => void
            send?: (channel: string, payload?: unknown) => void
          }
        })
      | null
    if (!wc || !activeTab) return
    let unsubscribeSession: (() => void) | null = null
    let saveTimer: ReturnType<typeof setTimeout> | null = null
    let selectedSession:
      | {
          identity: ActiveConversationIdentity
          context: NonNullable<ReturnType<typeof resolveChatContext>>
        }
      | null = null
    const handledClientMessageIds = new Set<string>()

    const sendChatSnapshot = (
      chatId: string | null,
      exists: boolean,
      label?: string,
      selected?: ReturnType<typeof selectConversationForTab>,
      context?: ReturnType<typeof resolveChatContext>,
      seed?: ChatPageSeedSnapshot,
      sessionState?: Pick<StreamingSessionState<ChatMessage>, 'messages' | 'isStreaming' | 'error'>,
    ) => {
      const faviconStatus = chatId ? conversationFaviconStatusById[chatId] ?? null : null
      const messages = sessionState?.messages ?? (context
        ? BrowserShellStreamingSessionService.getMessages(context.identity.scopeId, context.identity.sessionId)
        : [])
      const isStreaming = sessionState?.isStreaming ?? faviconStatus === 'streaming'
      const payload: ChatPageSnapshot = {
        route: {
          chatId,
          exists,
          label,
        },
        ...(selected ? { conversation: toConversationSnapshot(selected) } : {}),
        ...(context ? { context } : {}),
        ...(context?.runtime ? { runtime: context.runtime } : {}),
        session: {
          isStreaming,
          faviconStatus,
          errorMessage: sessionState?.error?.message ?? null,
          messageCount: messages.length,
          messages,
        },
        ...(selected || seed?.prompt
          ? {
              composer: {
                draft: selected?.conversation.inputState?.inputValue ?? '',
                ...(seed?.prompt ? { pendingSeed: seed } : {}),
              },
            }
          : {}),
      }
      wc.internalPages?.postMessage?.('chat:snapshot', payload)
      wc.internalPages?.send?.('chat:snapshot', payload)
    }

    const persistSessionSoon = (
      context: NonNullable<ReturnType<typeof resolveChatContext>>,
      messages: ChatMessage[],
    ) => {
      if (saveTimer) clearTimeout(saveTimer)
      saveTimer = setTimeout(() => {
        void browserShellChatPersistence.save(
          context.identity.scopeId,
          context.identity.sessionId,
          {
            messages,
            persistence: { updatedAt: Date.now() },
          },
          { persistenceRootPath: context.identity.persistenceRootPath },
        )
      }, 250)
    }

    const bindLiveSession = async (
      selected: ActiveConversationIdentity,
      context: NonNullable<ReturnType<typeof resolveChatContext>>,
      seed?: ChatPageSeedSnapshot,
    ) => {
      selectedSession = { identity: selected, context }
      setBrowserShellChatContext(context.identity.scopeId, context.identity.sessionId, context)

      unsubscribeSession?.()
      unsubscribeSession = BrowserShellStreamingSessionService.subscribe(
        context.identity.scopeId,
        context.identity.sessionId,
        (state) => {
          sendChatSnapshot(
            selected.conversation.id,
            true,
            selected.conversation.label,
            selected,
            context,
            seed,
            state,
          )
          if (!state.isStreaming) {
            persistSessionSoon(context, state.messages)
          }
        },
        context.identity.cwdPath,
      )

      const existingMessages = BrowserShellStreamingSessionService.getMessages(
        context.identity.scopeId,
        context.identity.sessionId,
      )
      if (existingMessages.length > 0) return

      try {
        const persisted = await browserShellChatPersistence.load(
          context.identity.scopeId,
          context.identity.sessionId,
          { persistenceRootPath: context.identity.persistenceRootPath },
        )
        if (persisted.messages?.length) {
          BrowserShellStreamingSessionService.setMessages(
            context.identity.scopeId,
            context.identity.sessionId,
            persisted.messages,
          )
        }
      } catch {
        // History hydration is best effort; a live send can still proceed.
      }
    }

    const getRequest = () => ({
      browserTabId: activeTab.tabId,
      profileId: currentProfile?.id ?? null,
      label: getBrowserTabChromeTitle(activeTab, 'New Chat'),
    })

    const handleReady = (chatId: string | null) => {
      postAppearanceStateToInternalPage(
        wc as (InternalPageThemeWebContents & ProfileStateWebContents) | null,
        effectiveTheme,
        profilePayload,
      )
      if (!chatId) {
        void openChatInCurrentTab({
          browserTabId: activeTab.tabId,
          navigationMode: 'replace',
        })
        return
      }
      const selected = selectConversationForTab({ ...getRequest(), conversationId: chatId })
      const context = resolveChatContext(selected)
      sendChatSnapshot(chatId, Boolean(selected), selected?.conversation.label, selected, context)
      if (selected && context) {
        void bindLiveSession(selected, context)
      }
    }

    const handleOpenSidePanel = (chatId: string) => {
      const selected = selectConversationForTab({ ...getRequest(), conversationId: chatId })
      if (!selected) {
        sendChatSnapshot(chatId, false)
        return
      }
      void openChatSplit({ chatId })
    }

    const ensureCommandSession = (chatId: string) => {
      if (selectedSession?.identity.conversation.id === chatId) return selectedSession
      const selected = selectConversationForTab({ ...getRequest(), conversationId: chatId })
      const context = selected ? resolveChatContext(selected) : null
      if (!selected || !context) {
        sendChatSnapshot(chatId, false)
        return null
      }
      void bindLiveSession(selected, context)
      return { identity: selected, context }
    }

    const handleSendCommand = (command: Extract<ChatPageCommand, { type: 'send' | 'steer' }>) => {
      if (command.clientMessageId) {
        if (handledClientMessageIds.has(command.clientMessageId)) return
        handledClientMessageIds.add(command.clientMessageId)
      }
      const session = ensureCommandSession(command.chatId)
      if (!session) return
      const trimmed = command.text.trim()
      if (!trimmed) return

      if (command.type === 'steer') {
        // Internal-page steering uses the same command envelope, but the
        // active-turn control currently lives inside the shell surface hook.
        return
      }

      updateConversationInputState(session.identity.scopeId, session.identity.conversation.id, { inputValue: '' })
      void BrowserShellStreamingSessionService.sendMessage(
        session.context.identity.scopeId,
        session.context.identity.sessionId,
        {
          text: trimmed,
          ...(command.htmlContent
            ? { metadata: { htmlContent: command.htmlContent } }
            : {}),
        },
        {
          body: {
            model: session.context.runtime.model,
            provider: session.context.runtime.provider,
            intelligenceLevel: session.context.runtime.intelligenceLevel,
            speed: session.context.runtime.speed,
            browserUrl: session.context.browserUrl,
            currentBrowserTab: session.context.currentBrowserTab,
            openBrowserTabs: session.context.openBrowserTabs,
            agentExecutionMode: session.context.runtime.agentExecutionMode,
            ...(command.mentionContexts?.length ? { mentionContexts: command.mentionContexts } : {}),
          },
        },
        session.context.identity.cwdPath,
      )
    }

    const offCommand = wc.internalPages?.onMessage?.('chat:command', (rawPayload: unknown) => {
      const command = toChatPageCommand(rawPayload)
      if (!command) return
      if (command.type === 'ready') {
        handleReady(command.chatId)
      } else if (command.type === 'open-side-panel') {
        handleOpenSidePanel(command.chatId)
      } else if (command.type === 'send' || command.type === 'steer') {
        handleSendCommand(command)
      } else if (command.type === 'set-draft') {
        const session = ensureCommandSession(command.chatId)
        if (session) {
          updateConversationInputState(session.identity.scopeId, session.identity.conversation.id, {
            inputValue: command.value,
          })
        }
      } else if (command.type === 'update-runtime') {
        setRuntimeSelection(command.chatId, command.runtime)
      } else if (command.type === 'cancel') {
        const session = ensureCommandSession(command.chatId)
        if (session) {
          const { scopeId, sessionId } = session.context.identity
          browserShellSolTurnStore.markActiveTurnStopped(scopeId, sessionId)
          BrowserShellStreamingSessionService.stop(scopeId, sessionId)
        }
      }
    }) ?? (() => {})

    return () => {
      unsubscribeSession?.()
      if (saveTimer) clearTimeout(saveTimer)
      offCommand()
    }
  }, [
    activeTab,
    activeWebContents,
    currentProfile?.id,
    effectiveTheme,
    openChatInCurrentTab,
    openChatSplit,
    profilePayload,
    conversationFaviconStatusById,
    resolveChatContext,
    selectConversationForTab,
    setRuntimeSelection,
    updateConversationInputState,
  ])
}
