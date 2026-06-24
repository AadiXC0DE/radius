import * as React from 'react'

import {
  useChatSession as useChatSessionBase,
  type UseChatSessionReturn,
} from '@inspector/chat-ui'
import type { ResubmitMessageRequest } from '@inspector/chat-ui'
import type { ChatAttachment, ChatMessage, ChatMessageMetadata } from '@inspector/contracts'
import type { MessageInput, SendMessageOptions, SendMessageWithPreflightOptions } from '@inspector/chat-core'
import type { BrowserShellChatEndPayload } from '@shared/chat/contracts'
import type { BrowserShellChatPersistenceState } from '@shared/chat/history-contracts'

import { browserShellChatPersistence } from '../../transport/browser-shell-chat-persistence'
import { steerActiveBrowserShellChatTurn } from '../../transport/browser-shell-chat-transport'
import { webMessageBuilder } from '../../transport/web-message-builder'
import { BrowserShellStreamingSessionService } from '../browser-shell-streaming-session'
import {
  clearBrowserShellChatContext,
  setBrowserShellChatContext,
} from '../browser-shell-chat-context-registry'
import { browserShellSolTurnStore } from '../browser-shell-sol-turn-store'
import { useBrowserShellChatHost } from '../browser-shell-chat-host'
import {
  hydrateBrowserShellChatTurnJournal,
  subscribeHydratedBrowserShellActiveTurn,
} from '../browser-shell-chat-turn-hydration'
import type { ActiveConversationIdentity } from '../../context/chat-conversations-state'
import {
  buildResubmitMessageInput,
  buildResubmitSendOptions,
} from './use-browser-shell-chat-session.helpers'
import { useBrowserShellSolTurnSnapshot } from './use-browser-shell-sol-turn-snapshot'
import { debugChatSend, warnChatSend } from '../../debug/chat-send-debug-log'

export type BrowserShellUseChatSessionReturn =
  Omit<UseChatSessionReturn<ChatMessage>, 'sendMessageWithPreflight'> & {
    chatContext: NonNullable<ReturnType<typeof useBrowserShellChatHost>['activeChatContext']>
    lastTurnEnd: BrowserShellChatEndPayload | null
    steerMessage: (input: MessageInput, options?: SendMessageOptions) => Promise<boolean>
    sendMessageWithPreflight: (
      input: MessageInput,
      options?: BrowserShellSendMessageWithPreflightOptions,
    ) => Promise<void>
    resubmitMessage: (payload: ResubmitMessageRequest) => Promise<void>
  }

type OptionsWithBody = { body?: SendMessageOptions['body'] }
export type BrowserShellPreflightBodyPatch = Partial<NonNullable<SendMessageOptions['body']>>

function imageAttachmentToSteerImage(attachment: ChatAttachment):
  | { type: 'image'; data: string; mimeType: string }
  | null {
  const dataUrl = attachment.dataUrl
  if (!dataUrl) return null
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(dataUrl)
  if (!match) return null
  return {
    type: 'image',
    mimeType: attachment.mimeType || match[1],
    data: match[2],
  }
}

export type BrowserShellSendMessageWithPreflightOptions =
  SendMessageWithPreflightOptions<ChatMessage> & {
    resolveBodyAfterPreflight?: () => Promise<BrowserShellPreflightBodyPatch | void>
  }

// `T extends OptionsWithBody` carries the caller's narrower options
// shape (e.g. SendMessageWithPreflightOptions) through the spread, but
// TypeScript can't narrow the spread itself when `T` is generic. The
// `as T` cast at the destructure and the trailing `as T & { body: ... }`
// at the return are the standard workaround — see microsoft/TypeScript#42825.
function mergeOptionsWithHostBody<T extends OptionsWithBody>(
  options: T | undefined,
  host: NonNullable<ReturnType<typeof useBrowserShellChatHost>['activeChatContext']>,
): T & { body: NonNullable<SendMessageOptions['body']> } {
  return {
    ...(options as T),
    body: {
      ...options?.body,
      model: host.runtime.model,
      provider: host.runtime.provider,
      intelligenceLevel: host.runtime.intelligenceLevel,
      speed: host.runtime.speed,
      browserUrl: host.browserUrl ?? options?.body?.browserUrl,
      currentBrowserTab: host.currentBrowserTab ?? options?.body?.currentBrowserTab,
      visibleBrowserTabs: host.visibleBrowserTabs?.length ? host.visibleBrowserTabs : options?.body?.visibleBrowserTabs,
      browserViewContext: host.browserViewContext ?? options?.body?.browserViewContext,
      openBrowserTabs: host.openBrowserTabs.length > 0 ? host.openBrowserTabs : options?.body?.openBrowserTabs,
      surfaceMode: host.surfaceMode ?? options?.body?.surfaceMode,
      agentExecutionMode: host.runtime.agentExecutionMode,
    },
  } as T & { body: NonNullable<SendMessageOptions['body']> }
}

function cancelActiveBrowserShellSolTurn(scopeId: string, sessionId: string): void {
  const {
    activeTurnId,
    activeRequestId,
  } = browserShellSolTurnStore.getSnapshot(scopeId, sessionId)
  if (!activeTurnId && !activeRequestId) return

  window.browserShell.chatTurnCancel({
    ...(activeTurnId ? { turnId: activeTurnId } : {}),
    ...(activeRequestId ? { requestId: activeRequestId } : {}),
  })
}

export function stopBrowserShellChatSession(
  scopeId: string,
  sessionId: string,
  cwdPath?: string,
  options: { showStoppedNotice?: boolean } = {},
): void {
  cancelActiveBrowserShellSolTurn(scopeId, sessionId)
  if (options.showStoppedNotice !== false) {
    browserShellSolTurnStore.markActiveTurnStopped(scopeId, sessionId)
  }
  BrowserShellStreamingSessionService.stop(scopeId, sessionId, cwdPath)
}

/**
 * Bind a chat session to a specific browser-shell conversation identity.
 *
 * The identity is required: callers that want the host's currently
 * active conversation should use `useActiveBrowserShellChatSession`,
 * which falls back to `host.activeChatContext` and throws if there is
 * no active context.
 */
export function useBrowserShellChatSession(
  identity: ActiveConversationIdentity,
): BrowserShellUseChatSessionReturn {
  const host = useBrowserShellChatHost()
  const { resolveChatContext } = host
  const chatContext = React.useMemo(
    () => resolveChatContext(identity),
    [identity, resolveChatContext],
  )
  const resolveLatestChatContext = React.useCallback(
    () => resolveChatContext(identity),
    [identity, resolveChatContext],
  )

  if (!chatContext) {
    throw new Error('useBrowserShellChatSession could not resolve a chat context for the given identity')
  }

  return useBoundChatSession(chatContext, resolveLatestChatContext)
}

/**
 * Bind a chat session to the host's currently-active conversation
 * (whatever browser tab the user is looking at). Throws if there's no
 * active conversation, so callers that aren't sure should branch on
 * `useBrowserShellChatHost().activeChatContext` first.
 */
export function useActiveBrowserShellChatSession(): BrowserShellUseChatSessionReturn {
  const host = useBrowserShellChatHost()
  const chatContext = host.activeChatContext
  const resolveLatestChatContext = React.useCallback(
    () => host.resolveChatContext(host.activeConversation),
    [host],
  )

  if (!chatContext) {
    throw new Error('useActiveBrowserShellChatSession requires an active browser-shell chat context')
  }

  return useBoundChatSession(chatContext, resolveLatestChatContext)
}

function useBoundChatSession(
  chatContext: NonNullable<ReturnType<typeof useBrowserShellChatHost>['activeChatContext']>,
  resolveLatestChatContext: () => NonNullable<ReturnType<typeof useBrowserShellChatHost>['activeChatContext']> | null,
): BrowserShellUseChatSessionReturn {
  const scopeId = chatContext.identity.scopeId
  const sessionId = chatContext.identity.sessionId

  React.useEffect(() => {
    setBrowserShellChatContext(scopeId, sessionId, chatContext)
    return () => clearBrowserShellChatContext(scopeId, sessionId)
  }, [chatContext, scopeId, sessionId])

  const persistenceContext = React.useMemo(() => ({
    persistenceRootPath: chatContext.identity.persistenceRootPath,
  }), [chatContext.identity.persistenceRootPath])

  const baseSession = useChatSessionBase<ChatMessage, ChatMessageMetadata, BrowserShellChatPersistenceState>({
    scopeId,
    sessionId,
    streamingService: BrowserShellStreamingSessionService,
    persistence: browserShellChatPersistence,
    workspacePath: chatContext.identity.cwdPath,
    persistenceContext,
  })
  const solTurnSnapshot = useBrowserShellSolTurnSnapshot(scopeId, sessionId)
  const effectiveIsStreaming = baseSession.isStreaming || solTurnSnapshot.isStreaming
  const hydratedConversationRef = React.useRef<string | null>(null)

  React.useEffect(() => {
    if (solTurnSnapshot.isStreaming || solTurnSnapshot.state.events.length > 0) return
    if (hydratedConversationRef.current === chatContext.identity.conversationId) return
    hydratedConversationRef.current = chatContext.identity.conversationId
    let cancelled = false
    void hydrateBrowserShellChatTurnJournal({
      conversationId: chatContext.identity.conversationId,
      shouldHydrate: () => !cancelled,
      scopeId,
      sessionId,
    }).catch(() => {
      // Hydration is an optimization path; persisted chat messages still render.
    })
    return () => {
      cancelled = true
    }
  }, [
    chatContext.identity.conversationId,
    scopeId,
    sessionId,
    solTurnSnapshot.isStreaming,
    solTurnSnapshot.state.events.length,
  ])

  React.useEffect(() => {
    return subscribeHydratedBrowserShellActiveTurn({ scopeId, sessionId }) ?? undefined
  }, [
    scopeId,
    sessionId,
    solTurnSnapshot.activeTurnHydrated,
    solTurnSnapshot.activeTurnId,
    solTurnSnapshot.isStreaming,
  ])

  React.useEffect(() => {
    BrowserShellStreamingSessionService.setModel(scopeId, sessionId, chatContext.runtime.model)
  }, [chatContext.runtime.model, scopeId, sessionId])

  const sendMessage = React.useCallback(
    async (input: MessageInput, options?: SendMessageOptions) => {
      await baseSession.sendMessage(input, mergeOptionsWithHostBody(options, chatContext))
    },
    [baseSession, chatContext],
  )

  const stop = React.useCallback(() => {
    stopBrowserShellChatSession(scopeId, sessionId, chatContext.identity.cwdPath)
  }, [chatContext.identity.cwdPath, scopeId, sessionId])

  const steerMessage = React.useCallback(
    async (input: MessageInput, options?: SendMessageOptions) => {
      const merged = mergeOptionsWithHostBody(options, chatContext)
      debugChatSend('browser-shell-session:steer-message-start', {
        scopeId,
        sessionId,
        conversationId: chatContext.identity.conversationId,
        textLength: input.text.trim().length,
        delivery: typeof input.metadata?.delivery === 'string' ? input.metadata.delivery : null,
        imageAttachmentCount: merged.body.imageAttachments?.length ?? 0,
      })
      // Stamp the active turn onto the steer message so the transcript can
      // anchor this bubble to its run by turnId instead of re-deriving turn
      // membership from a fragile non-steer message counter.
      const steerSnapshot = browserShellSolTurnStore.getSnapshot(scopeId, sessionId)
      const baseMetadata = (input.metadata as ChatMessageMetadata | undefined) ?? undefined
      const userMessage = webMessageBuilder.createUserMessage({
        text: input.text,
        metadata: steerSnapshot.activeTurnId
          ? ({ ...baseMetadata, turnId: steerSnapshot.activeTurnId } as ChatMessageMetadata)
          : baseMetadata,
      })
      const steered = await steerActiveBrowserShellChatTurn({
        scopeId,
        sessionId,
        text: input.text,
        message: userMessage,
        imageAttachments: merged.body.imageAttachments,
      })
      debugChatSend('browser-shell-session:steer-transport-result', {
        scopeId,
        sessionId,
        conversationId: chatContext.identity.conversationId,
        steered,
      })
      if (steered) return true

      const { activeTurnId, activeRequestId, isStreaming } =
        browserShellSolTurnStore.getSnapshot(scopeId, sessionId)
      debugChatSend('browser-shell-session:steer-fallback-snapshot', {
        scopeId,
        sessionId,
        conversationId: chatContext.identity.conversationId,
        isStreaming,
        activeTurnId: activeTurnId ?? null,
        activeRequestId: activeRequestId ?? null,
      })
      if (!isStreaming || !activeTurnId || !activeRequestId) {
        warnChatSend('browser-shell-session:steer-no-active-turn', {
          scopeId,
          sessionId,
          conversationId: chatContext.identity.conversationId,
          isStreaming,
          activeTurnId: activeTurnId ?? null,
          activeRequestId: activeRequestId ?? null,
        })
        return false
      }
      const images = merged.body.imageAttachments
        ?.map(imageAttachmentToSteerImage)
        .filter((image): image is { type: 'image'; data: string; mimeType: string } => Boolean(image))
      const response = await window.browserShell.chatTurnSteer({
        turnId: activeTurnId,
        requestId: activeRequestId,
        message: input.text,
        ...(images?.length ? { images } : {}),
      })
      debugChatSend('browser-shell-session:steer-fallback-response', {
        scopeId,
        sessionId,
        conversationId: chatContext.identity.conversationId,
        activeTurnId,
        activeRequestId,
        ok: response.ok,
        error: response.ok ? null : response.error ?? null,
        imageCount: images?.length ?? 0,
      })
      if (response.ok) {
        baseSession.setMessages([...baseSession.messages, userMessage])
      }
      return response.ok
    },
    [baseSession, chatContext, scopeId, sessionId],
  )

  const sendMessageWithPreflight = React.useCallback(
    async (input: MessageInput, options?: BrowserShellSendMessageWithPreflightOptions) => {
      const {
        resolveBodyAfterPreflight,
        preflight,
        ...baseOptions
      } = options ?? {}
      const preparedOptions: SendMessageWithPreflightOptions<ChatMessage> = {
        ...baseOptions,
        body: mergeOptionsWithHostBody(baseOptions, chatContext).body,
      }
      if (preflight || resolveBodyAfterPreflight) {
        preparedOptions.preflight = async () => {
          await preflight?.()
          const refreshedContext = resolveLatestChatContext() ?? chatContext
          preparedOptions.body = mergeOptionsWithHostBody(
            { body: preparedOptions.body },
            refreshedContext,
          ).body
          const bodyPatch = await resolveBodyAfterPreflight?.()
          if (bodyPatch) {
            preparedOptions.body = {
              ...preparedOptions.body,
              ...bodyPatch,
            }
          }
        }
      }
      await baseSession.sendMessageWithPreflight(input, preparedOptions)
    },
    [baseSession, chatContext, resolveLatestChatContext],
  )

  const resubmitMessage = React.useCallback(
    async ({ messageIndex, combinedMessage, metadata, body }: ResubmitMessageRequest) => {
      // 1. Validate the request: reject empty submissions and out-of-range indices.
      const trimmed = combinedMessage.trim()
      if (!trimmed && !metadata?.attachments?.length && !metadata?.imageAttachments?.length) return

      const snapshot = baseSession.messages
      if (messageIndex < 0 || messageIndex >= snapshot.length) return

      const target = snapshot[messageIndex]
      if (!target || target.role !== 'user') return

      // 2. Build the transcript prefix that the replacement run should use.
      const baseMessages = snapshot.slice(0, messageIndex)

      // 3. Build the body the backend expects, then merge in the host
      //    runtime/context bits.
      const merged = mergeOptionsWithHostBody(buildResubmitSendOptions(body), chatContext)
      const { preflight: _preflight, ...mergedForPreflight } = merged

      // 4. Send.
      await baseSession.sendMessageWithPreflight(
        buildResubmitMessageInput({ combinedMessage, metadata }),
        {
          ...mergedForPreflight,
          baseMessages,
          kind: 'resubmit',
          rollbackMessagesOnError: snapshot,
        },
      )
    },
    [baseSession, chatContext],
  )

  const agentRuns = React.useMemo(() => {
    if (solTurnSnapshot.agentRuns.length === 0) return baseSession.agentRuns
    const directTurnIndexes = new Set(solTurnSnapshot.agentRuns.map((run) => run.turnIndex))
    return [
      ...baseSession.agentRuns.filter((run) => !directTurnIndexes.has(run.turnIndex)),
      ...solTurnSnapshot.agentRuns,
    ].sort((a, b) => {
      if (a.turnIndex !== b.turnIndex) return a.turnIndex - b.turnIndex
      return a.key.localeCompare(b.key)
    })
  }, [baseSession.agentRuns, solTurnSnapshot.agentRuns])

  const agentItems = React.useMemo(
    () => agentRuns.flatMap((run) => run.items),
    [agentRuns],
  )

  const agentEvents = solTurnSnapshot.state.agentEvents.length > 0
    ? solTurnSnapshot.state.agentEvents
    : baseSession.agentEvents

  return {
    ...baseSession,
    isStreaming: effectiveIsStreaming,
    agentEvents,
    agentItems,
    agentRuns,
    contextState: solTurnSnapshot.state.contextState ?? baseSession.contextState,
    lastTurnEnd: solTurnSnapshot.end,
    sendMessage,
    sendMessageWithPreflight,
    stop,
    chatContext,
    steerMessage,
    resubmitMessage,
  }
}
