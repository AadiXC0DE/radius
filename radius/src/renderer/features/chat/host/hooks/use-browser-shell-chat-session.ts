import * as React from 'react'

import {
  useChatSession as useChatSessionBase,
  type UseChatSessionReturn,
} from '@inspector/chat-ui'
import type { ResubmitMessageRequest } from '@inspector/chat-ui'
import type { ChatAttachment, ChatMessage, ChatMessageMetadata } from '@inspector/contracts'
import type {
  MessageInput,
  SendMessageOptions,
  SendMessageWithPreflightOptions,
  RadiusReducedPlanProgress,
} from '@inspector/chat-core'
import {
  CHAT_TURN_HYDRATE_MAX_RECENT_TURNS,
  type BrowserShellChatEndPayload,
} from '@shared/chat/contracts'
import type { BrowserShellChatPersistenceState } from '@shared/chat/history-contracts'

import { browserShellChatPersistence } from '../../transport/browser-shell-chat-persistence'
import { steerActiveBrowserShellChatTurn } from '../../transport/browser-shell-chat-transport'
import { webMessageBuilder } from '../../transport/web-message-builder'
import { BrowserShellStreamingSessionService } from '../browser-shell-streaming-session'
import { nativeSteerImageAttachments } from '../chat-steer-policy'
import { chatSteerFileAttachments } from '@shared/chat/steer-attachments'
import { buildChatQuoteContext } from '../chat-surface-quote-attachments'
import {
  clearBrowserShellChatContext,
  setBrowserShellChatContext,
} from '../browser-shell-chat-context-registry'
import { browserShellRadiusTurnStore } from '../browser-shell-radius-turn-store'
import { waitForBrowserShellSteerTarget } from '../browser-shell-steer-target'
import { browserShellPendingSteersStore } from '../browser-shell-pending-steers-store'
import { useBrowserShellChatHost } from '../browser-shell-chat-host'
import {
  hydrateBrowserShellChatTurnJournal,
  expandBrowserShellChatTurnHydration,
  attachVisibleBrowserShellActiveTurnControl,
  subscribeHydratedBrowserShellActiveTurn,
} from '../browser-shell-chat-turn-hydration'
import type { ActiveConversationIdentity } from '../../context/chat-conversations-state'
import {
  buildResubmitMessageInput,
  buildResubmitSendOptions,
} from './use-browser-shell-chat-session.helpers'
import { useBrowserShellRadiusTurnSnapshot } from './use-browser-shell-radius-turn-snapshot'
export { stopBrowserShellChatSession } from '../browser-shell-chat-session-control'
import { stopBrowserShellChatSession } from '../browser-shell-chat-session-control'

export type BrowserShellUseChatSessionReturn =
  Omit<UseChatSessionReturn<ChatMessage>, 'sendMessageWithPreflight'> & {
    chatContext: NonNullable<ReturnType<typeof useBrowserShellChatHost>['activeChatContext']>
    activeTurnId: string | null
    activeTurnIndex: number | null
    planProgress: RadiusReducedPlanProgress[]
    lastTurnEnd: BrowserShellChatEndPayload | null
    steerMessage: (input: MessageInput, options?: BrowserShellSteerMessageOptions) => Promise<boolean>
    sendMessageWithPreflight: (
      input: MessageInput,
      options?: BrowserShellSendMessageWithPreflightOptions,
    ) => Promise<void>
    resubmitMessage: (payload: ResubmitMessageRequest) => Promise<void>
    /** Widen the hydrated turn window for this conversation (older turns on demand). */
    expandHydration: () => void
  }

type BrowserShellSteerMessageOptions = SendMessageOptions & { expectedTurnId?: string }

// chat-core types `sendMessage` options on ChatMessageLike but the preflight
// path on ChatMessage; the host merge keeps whichever the caller passed.
type OptionsWithBody = { body?: SendMessageOptions<ChatMessage>['body'] | SendMessageOptions['body'] }
export type BrowserShellPreflightBodyPatch = Partial<NonNullable<SendMessageOptions<ChatMessage>['body']>>

function imageAttachmentToSteerImage(attachment: ChatAttachment):
  | { type: 'image'; data: string; mimeType: string }
  | null {
  const dataUrl = attachment.dataUrl
  if (!dataUrl) return null
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(dataUrl)
  if (!match) return null
  const mimeType = attachment.mimeType || match[1]
  if (!mimeType.toLowerCase().startsWith('image/') || !match[1].toLowerCase().startsWith('image/')) return null
  return {
    type: 'image',
    mimeType,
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
): T & { body: NonNullable<T['body']> } {
  return {
    ...(options as T),
    body: {
      ...options?.body,
      model: options?.body?.model ?? host.runtime.model,
      provider: options?.body?.provider ?? host.runtime.provider,
      credentialSource: options?.body?.credentialSource ?? host.runtime.credentialSource,
      intelligenceLevel: options?.body?.intelligenceLevel ?? host.runtime.intelligenceLevel,
      speed: options?.body?.speed ?? host.runtime.speed,
      browserUrl: host.browserUrl ?? options?.body?.browserUrl,
      currentBrowserTab: host.currentBrowserTab ?? options?.body?.currentBrowserTab,
      visibleBrowserTabs: host.visibleBrowserTabs?.length ? host.visibleBrowserTabs : options?.body?.visibleBrowserTabs,
      browserViewContext: host.browserViewContext ?? options?.body?.browserViewContext,
      openBrowserTabs: host.openBrowserTabs.length > 0 ? host.openBrowserTabs : options?.body?.openBrowserTabs,
      surfaceMode: host.surfaceMode ?? options?.body?.surfaceMode,
      agentExecutionMode: options?.body?.agentExecutionMode ?? host.runtime.agentExecutionMode,
    },
  } as T & { body: NonNullable<T['body']> }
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
  surfaceId?: string,
): BrowserShellUseChatSessionReturn {
  const host = useBrowserShellChatHost()
  const { resolveChatContext } = host
  const chatContext = resolveChatContext(identity)
  const resolveLatestChatContext = React.useCallback(
    () => resolveChatContext(identity),
    [identity, resolveChatContext],
  )

  if (!chatContext) {
    throw new Error('useBrowserShellChatSession could not resolve a chat context for the given identity')
  }

  return useBoundChatSession(chatContext, resolveLatestChatContext, surfaceId)
}

/**
 * Bind a chat session to the host's currently-active conversation
 * (whatever browser tab the user is looking at). Throws if there's no
 * active conversation, so callers that aren't sure should branch on
 * `useBrowserShellChatHost().activeChatContext` first.
 */
export function useActiveBrowserShellChatSession(): BrowserShellUseChatSessionReturn {
  const host = useBrowserShellChatHost()
  const { activeChatContext: chatContext, activeConversation, resolveChatContext } = host
  const resolveLatestChatContext = React.useCallback(
    () => resolveChatContext(activeConversation),
    [activeConversation, resolveChatContext],
  )

  if (!chatContext) {
    throw new Error('useActiveBrowserShellChatSession requires an active browser-shell chat context')
  }

  return useBoundChatSession(chatContext, resolveLatestChatContext)
}

function useBoundChatSession(
  chatContext: NonNullable<ReturnType<typeof useBrowserShellChatHost>['activeChatContext']>,
  resolveLatestChatContext: () => NonNullable<ReturnType<typeof useBrowserShellChatHost>['activeChatContext']> | null,
  surfaceId?: string,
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
  const pendingSteers = React.useSyncExternalStore(
    browserShellPendingSteersStore.subscribe,
    React.useCallback(() => browserShellPendingSteersStore.getSnapshot(scopeId, sessionId), [scopeId, sessionId]),
  )
  const messages = React.useMemo(() => {
    const confirmedIds = new Set(baseSession.messages.map(message => message.metadata?.clientMessageId))
    return pendingSteers.length
      ? [...baseSession.messages, ...pendingSteers.filter(message => !confirmedIds.has(message.metadata?.clientMessageId))]
      : baseSession.messages
  }, [baseSession.messages, pendingSteers])
  const radiusTurnSnapshot = useBrowserShellRadiusTurnSnapshot(scopeId, sessionId)
  const effectiveIsStreaming = baseSession.isStreaming || radiusTurnSnapshot.isStreaming
  const hydratedConversationRef = React.useRef<string | null>(null)

  React.useEffect(() => {
    if (radiusTurnSnapshot.isStreaming || radiusTurnSnapshot.state.events.length > 0) return
    if (hydratedConversationRef.current === chatContext.identity.conversationId) return
    hydratedConversationRef.current = chatContext.identity.conversationId
    let cancelled = false
    void hydrateBrowserShellChatTurnJournal({
      conversationId: chatContext.identity.conversationId,
      projectPath: chatContext.identity.projectPath ?? chatContext.identity.cwdPath ?? null,
      shouldHydrate: () => !cancelled,
      scopeId,
      sessionId,
      recentTurnLimit: CHAT_TURN_HYDRATE_MAX_RECENT_TURNS,
    }).catch(() => {
      // Hydration is an optimization path; persisted chat messages still render.
    })
    return () => {
      cancelled = true
    }
  }, [
    chatContext.identity.conversationId,
    chatContext.identity.cwdPath,
    chatContext.identity.projectPath,
    scopeId,
    sessionId,
    radiusTurnSnapshot.isStreaming,
    radiusTurnSnapshot.state.events.length,
  ])

  const expandHydration = React.useCallback(() => {
    void expandBrowserShellChatTurnHydration({
      conversationId: chatContext.identity.conversationId,
      projectPath: chatContext.identity.projectPath ?? chatContext.identity.cwdPath ?? null,
      scopeId,
      sessionId,
    }).catch(() => {
      // Best-effort: the bounded recent-turns view still renders on failure.
    })
  }, [
    chatContext.identity.conversationId,
    chatContext.identity.cwdPath,
    chatContext.identity.projectPath,
    scopeId,
    sessionId,
  ])

  React.useEffect(() => {
    if (!surfaceId) return undefined
    return attachVisibleBrowserShellActiveTurnControl({
      scopeId,
      sessionId,
      conversationId: chatContext.identity.conversationId,
      surfaceId,
    }) ?? undefined
  }, [
    scopeId,
    sessionId,
    chatContext.identity.conversationId,
    radiusTurnSnapshot.activeTurnId,
    radiusTurnSnapshot.isStreaming,
    surfaceId,
  ])

  React.useEffect(() => {
    return subscribeHydratedBrowserShellActiveTurn({
      scopeId,
      sessionId,
      conversationId: chatContext.identity.conversationId,
    }) ?? undefined
  }, [
    scopeId,
    sessionId,
    chatContext.identity.conversationId,
    radiusTurnSnapshot.activeTurnHydrated,
    radiusTurnSnapshot.activeTurnId,
    radiusTurnSnapshot.isStreaming,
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
    async (input: MessageInput, options?: BrowserShellSteerMessageOptions) => {
      const merged = mergeOptionsWithHostBody(options, chatContext)
      const baseMetadata = input.metadata as ChatMessageMetadata | undefined
      const initialTarget = browserShellRadiusTurnStore.getSnapshot(scopeId, sessionId)
      let userMessage = webMessageBuilder.createUserMessage({
        text: input.text,
        metadata: {
          ...baseMetadata,
          delivery: 'steer',
          ...(initialTarget.isStreaming && initialTarget.activeTurnId ? { turnId: initialTarget.activeTurnId } : {}),
        },
      })
      const clientMessageId = baseMetadata?.clientMessageId ?? userMessage.id
      userMessage.metadata = { ...userMessage.metadata, clientMessageId }
      // Show user intent immediately; native turn startup is an internal wait.
      // Question answers still appear only after their exact turn accepts them.
      const projectPending = options?.expectedTurnId === undefined
      if (projectPending) browserShellPendingSteersStore.put(scopeId, sessionId, userMessage)
      let delivered = false
      try {
        const steerSnapshot = options?.expectedTurnId !== undefined
          ? browserShellRadiusTurnStore.getSnapshot(scopeId, sessionId)
          : await waitForBrowserShellSteerTarget(scopeId, sessionId)
        if (!steerSnapshot) return false
        const targetTurnId = steerSnapshot.activeTurnId
        const targetRequestId = steerSnapshot.activeRequestId
        if (!steerSnapshot.isStreaming || !targetTurnId) return false
        if (options?.expectedTurnId !== undefined && targetTurnId !== options.expectedTurnId) return false
        userMessage = { ...userMessage, metadata: { ...userMessage.metadata, turnId: targetTurnId } }
        if (projectPending) browserShellPendingSteersStore.put(scopeId, sessionId, userMessage)
        let steered = false
        const attachments = chatSteerFileAttachments(merged.body)
        try {
          const imageAttachments = nativeSteerImageAttachments(merged.body)
          steered = await steerActiveBrowserShellChatTurn({
            scopeId,
            sessionId,
            text: input.text,
            message: userMessage,
            imageAttachments,
            ...(attachments.length ? { attachments } : {}),
            expectedTurnId: targetTurnId,
          })
        } catch {
          // The service reported the steer as not delivered (turn.steer
          // contract: harnesses refuse steers they can't accept). Report "not
          // steered" so the composer's steer-or-queue policy re-delivers the
          // message as the next turn instead of throwing.
          return false
        }
        if (steered) {
          delivered = true
          return true
        }

        const { activeTurnId, activeRequestId, isStreaming } =
          browserShellRadiusTurnStore.getSnapshot(scopeId, sessionId)
        // Hydrated sessions may have no live transport, but must keep the same target.
        if (activeTurnId !== targetTurnId || activeRequestId !== targetRequestId) return false
        if (!isStreaming || !activeTurnId || !activeRequestId) {
          return false
        }
        const images = nativeSteerImageAttachments(merged.body)
          .map(imageAttachmentToSteerImage)
          .filter((image): image is { type: 'image'; data: string; mimeType: string } => Boolean(image))
        const response = await window.browserShell.chatTurnSteer({
          turnId: activeTurnId,
          requestId: activeRequestId,
          message: input.text,
          ...(userMessage.metadata?.clientMessageId ? { clientMessageId: userMessage.metadata.clientMessageId } : {}),
          ...(images?.length ? { images } : {}),
          ...(attachments.length ? { attachments } : {}),
        })
        if (response.ok) {
          BrowserShellStreamingSessionService.injectUserMessage(scopeId, sessionId, {
            text: input.text,
            metadata: userMessage.metadata,
          })
        }
        delivered = response.ok
        return delivered
      } finally {
        if (projectPending && !delivered) browserShellPendingSteersStore.remove(scopeId, sessionId, clientMessageId)
      }
    },
    [chatContext, scopeId, sessionId],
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
      const quoteContext = buildChatQuoteContext(metadata?.quoteAttachments ?? [])
      const trimmed = [combinedMessage.trim(), quoteContext].filter(Boolean).join('\n\n')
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
        buildResubmitMessageInput({ combinedMessage: trimmed, metadata }),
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
    if (radiusTurnSnapshot.agentRuns.length === 0) return baseSession.agentRuns
    const directTurnIndexes = new Set(radiusTurnSnapshot.agentRuns.map((run) => run.turnIndex))
    return [
      ...baseSession.agentRuns.filter((run) => !directTurnIndexes.has(run.turnIndex)),
      ...radiusTurnSnapshot.agentRuns,
    ].sort((a, b) => {
      if (a.turnIndex !== b.turnIndex) return a.turnIndex - b.turnIndex
      return a.key.localeCompare(b.key)
    })
  }, [baseSession.agentRuns, radiusTurnSnapshot.agentRuns])

  const agentItems = React.useMemo(
    () => agentRuns.flatMap((run) => run.items),
    [agentRuns],
  )

  const agentEvents = radiusTurnSnapshot.state.agentEvents.length > 0
    ? radiusTurnSnapshot.state.agentEvents
    : baseSession.agentEvents

  return {
    ...baseSession,
    messages,
    isStreaming: effectiveIsStreaming,
    agentEvents,
    agentItems,
    agentRuns,
    contextState: radiusTurnSnapshot.state.contextState ?? baseSession.contextState,
    activeTurnId: radiusTurnSnapshot.activeTurnId,
    activeTurnIndex: radiusTurnSnapshot.activeTurnIndex,
    planProgress: radiusTurnSnapshot.state.planProgress,
    lastTurnEnd: radiusTurnSnapshot.end,
    sendMessage,
    sendMessageWithPreflight,
    stop,
    chatContext,
    steerMessage,
    resubmitMessage,
    expandHydration,
  }
}
