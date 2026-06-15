import * as React from 'react'

import {
  useChatSession as useChatSessionBase,
  type UseChatSessionReturn,
} from '@inspector/chat-ui'
import type { ResubmitMessageRequest } from '@inspector/chat-ui/UserMessage'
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
import type { ActiveConversationIdentity } from '../../context/chat-conversations-state'
import {
  buildResubmitSendOptions,
  truncateMessagesAt,
} from './use-browser-shell-chat-session.helpers'
import { useBrowserShellSolTurnSnapshot } from './use-browser-shell-sol-turn-snapshot'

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
      openBrowserTabs: host.openBrowserTabs.length > 0 ? host.openBrowserTabs : options?.body?.openBrowserTabs,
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
    void window.browserShell.chatTurnHydrate({
      conversationId: chatContext.identity.conversationId,
    }).then((response) => {
      if (cancelled || !response.ok || response.turns.length === 0) return
      browserShellSolTurnStore.hydrateSession({
        scopeId,
        sessionId,
        turns: response.turns.map((turn) => ({
          turnId: turn.turnId,
          requestId: turn.requestId,
          status: turn.status,
          events: turn.events,
          end: turn.end,
        })),
      })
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
    const activeTurnId = solTurnSnapshot.activeTurnId
    if (!solTurnSnapshot.activeTurnHydrated || !solTurnSnapshot.isStreaming || !activeTurnId) return

    let disposed = false
    const latestSeq = () => {
      const snapshot = browserShellSolTurnStore.getSnapshot(scopeId, sessionId)
      return snapshot.state.events.reduce((max, event) => (
        event.turnId === activeTurnId ? Math.max(max, event.seq) : max
      ), 0)
    }
    const applyEvents = (events: Parameters<typeof browserShellSolTurnStore.applyEvents>[0]['events']) => {
      if (disposed || events.length === 0) return
      browserShellSolTurnStore.applyEvents({
        scopeId,
        sessionId,
        turnId: activeTurnId,
        events,
        isStreaming: true,
      })
    }
    const endTurn = (end: Parameters<typeof browserShellSolTurnStore.endTurn>[0]['end']) => {
      if (disposed) return
      browserShellSolTurnStore.endTurn({
        scopeId,
        sessionId,
        turnId: activeTurnId,
        end,
      })
    }
    const resume = async () => {
      try {
        const response = await window.browserShell.chatTurnResume({
          turnId: activeTurnId,
          afterSeq: latestSeq(),
        })
        if (!response.ok || disposed) return
        applyEvents(response.events)
        if (response.end) endTurn(response.end)
      } catch {
        // The regular transport path owns user-facing errors; hydration resume
        // only keeps recovered active turns live after a renderer refresh.
      }
    }

    const offEvents = window.browserShell.onChatTurnEvents(activeTurnId, (payload) => {
      applyEvents(payload.events)
    })
    const offEnd = window.browserShell.onChatTurnEnd(activeTurnId, endTurn)
    const poll = window.setInterval(() => {
      void resume()
    }, 2_000)
    void resume()

    return () => {
      disposed = true
      offEvents()
      offEnd()
      window.clearInterval(poll)
    }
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
      const userMessage = webMessageBuilder.createUserMessage({
        text: input.text,
        metadata: input.metadata as ChatMessageMetadata | undefined,
      })
      const steered = await steerActiveBrowserShellChatTurn({
        scopeId,
        sessionId,
        text: input.text,
        message: userMessage,
        imageAttachments: merged.body.imageAttachments,
      })
      if (steered) return true

      const { activeTurnId, activeRequestId, isStreaming } =
        browserShellSolTurnStore.getSnapshot(scopeId, sessionId)
      if (!isStreaming || !activeTurnId || !activeRequestId) return false
      const images = merged.body.imageAttachments
        ?.map(imageAttachmentToSteerImage)
        .filter((image): image is { type: 'image'; data: string; mimeType: string } => Boolean(image))
      const response = await window.browserShell.chatTurnSteer({
        turnId: activeTurnId,
        requestId: activeRequestId,
        message: input.text,
        ...(images?.length ? { images } : {}),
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
      if (!trimmed && !metadata?.imageAttachments?.length) return

      const snapshot = baseSession.messages
      if (messageIndex < 0 || messageIndex >= snapshot.length) return

      const target = snapshot[messageIndex]
      if (!target || target.role !== 'user') return

      // 2. Truncate everything after (and including) the failed turn.
      truncateMessagesAt(baseSession.setMessages, snapshot, messageIndex)

      // 3. Build the body the backend expects, then merge in the host
      //    runtime/context bits.
      const merged = mergeOptionsWithHostBody(buildResubmitSendOptions(body), chatContext)

      // 4. Send.
      await baseSession.sendMessage(
        {
          text: combinedMessage,
          ...(metadata
            ? {
                metadata: {
                  ...(metadata.htmlContent ? { htmlContent: metadata.htmlContent } : {}),
                  ...(metadata.imageAttachments
                    ? { imageAttachments: metadata.imageAttachments }
                    : {}),
                },
              }
            : {}),
        },
        merged,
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
