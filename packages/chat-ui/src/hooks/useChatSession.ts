/**
 * useChatSession — React hook that wraps a `StreamingSessionService` instance.
 *
 * Generic over message + metadata + persistence-state shapes so non-Inspector
 * hosts (browser-shell, etc.) can use it with their own types.
 *
 * Responsibilities:
 *   - Subscribe to engine state and reflect into React.
 *   - Load chat history on mount via the injected persistence.
 *   - Debounce-save chat history on changes.
 *   - Maintain an `IncrementalAgentProcessor` per session for O(k) re-renders.
 *
 * Inspector-specific bits (handled call IDs, title cache reads) are passed in
 * through the optional `extras` adapter.
 */
import * as React from 'react'

import type {
  ChatMessageLike,
  ChatPersistence,
  ChatPersistenceContext,
  PersistedChatSession,
} from '@inspector/contracts'
import {
  collectAgentEvents,
  IncrementalAgentProcessor,
  type AgentEventItem,
  type AgentRunEntry,
  type ContextWindowState,
  type StreamingSessionLifecycle,
  type StreamingSessionState,
  type StreamingSessionStatus,
  type StreamingSessionServiceImpl,
  type SendMessageOptions,
  type SendMessageWithPreflightOptions,
  type MessageInput,
} from '@inspector/chat-core'

export interface UseChatSessionExtras<TMessage, TPersistence> {
  /** Optional: hook to read+write Inspector-style "handled call IDs". */
  loadHandledCallIds?(sessionId: string, ids: string[]): void
  getHandledCallIdsForPersistence?(sessionId: string): string[]
  /** Optional: title to merge into persistence on save (e.g. Cerebras-generated). */
  getTitle?(sessionId: string): string | null | undefined
  /** Optional: revive Date fields on hydrated messages. */
  reviveMessages?(messages: unknown[]): TMessage[]
  /** Optional: backfill behaviour after history hydration. */
  onHistoryHydrated?(args: {
    scopeId: string
    sessionId: string
    messages: TMessage[]
    persistence: TPersistence | undefined
  }): void
}

export interface UseChatSessionOptions<TMessage extends ChatMessageLike, TMetadata, TPersistence> {
  /** Logical conversation scope (Inspector uses workspacePath). */
  scopeId: string
  /** Unique session ID (used as chatId). */
  sessionId: string
  /** Engine instance (the `StreamingSessionService` singleton or a fresh one). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  streamingService: StreamingSessionServiceImpl<TMessage, TMetadata> | any
  /** History load/save adapter. */
  persistence: ChatPersistence<TMessage, TPersistence>
  /**
   * Optional filesystem cwd hint for the agent run, passed through to
   * `streamingService.subscribe(scopeId, sessionId, callback, workspacePath)`.
   * Useful when the logical scope id is not the same as the on-disk path.
   */
  workspacePath?: string
  /**
   * Optional persistence context (e.g. an alternate filesystem root for
   * persistence storage when different from `scopeId`). Forwarded as the
   * 3rd arg to `persistence.load(scopeId, sessionId, persistenceContext)`
   * and 4th arg to `persistence.save(...)`.
   */
  persistenceContext?: ChatPersistenceContext
  /** Optional Inspector-specific hooks (handled call IDs, title, backfill). */
  extras?: UseChatSessionExtras<TMessage, TPersistence>
}

export interface UseChatSessionReturn<TMessage> {
  // State
  messages: TMessage[]
  isStreaming: boolean
  error: Error | null
  status: StreamingSessionStatus
  lifecycle: StreamingSessionLifecycle
  contextState: ContextWindowState | null

  // Actions
  sendMessage: (input: MessageInput, options?: SendMessageOptions) => Promise<void>
  sendMessageWithPreflight: (
    input: MessageInput,
    options?: SendMessageWithPreflightOptions<TMessage>,
  ) => Promise<void>
  stop: () => void
  clearError: () => void
  setMessages: (messages: TMessage[]) => void

  // Agent data (memoized from IncrementalAgentProcessor)
  agentEvents: ReturnType<IncrementalAgentProcessor['processEvents']>['events']
  agentItems: AgentEventItem[]
  agentRuns: AgentRunEntry[]

  // Metadata
  sessionId: string
}

const SAVE_DEBOUNCE_MS = 100

const defaultReviver = <T,>(messages: unknown[]): T[] =>
  (messages as Array<T & { createdAt?: unknown }>).map((msg) => {
    const rawCreatedAt = msg.createdAt
    return {
      ...msg,
      createdAt: rawCreatedAt ? new Date(rawCreatedAt as string) : undefined,
    } as T
  })

export function useChatSession<
  TMessage extends ChatMessageLike,
  TMetadata = unknown,
  TPersistence = unknown,
>({
  scopeId,
  sessionId,
  streamingService,
  persistence,
  workspacePath,
  persistenceContext,
  extras,
}: UseChatSessionOptions<TMessage, TMetadata, TPersistence>): UseChatSessionReturn<TMessage> {
  const reviveMessages = extras?.reviveMessages ?? defaultReviver<TMessage>

  // Local state synced from service
  const [state, setState] = React.useState<StreamingSessionState<TMessage>>(() => {
    const session = streamingService.getSession(scopeId, sessionId)
    return (
      session?.state ??
      ({
        messages: [],
        isStreaming: false,
        error: null,
        status: 'ready',
        lifecycle: { phase: 'idle', kind: null, activeTurnIndex: null },
        ttftMetrics: null,
        checkpointRefsVersion: 0,
      } as StreamingSessionState<TMessage>)
    )
  })

  const [historyLoaded, setHistoryLoaded] = React.useState(false)

  // Subscribe to service updates
  React.useEffect(() => {
    const unsubscribe = streamingService.subscribe(
      scopeId,
      sessionId,
      (newState: StreamingSessionState<TMessage>) => {
        setState({ ...newState })
      },
      workspacePath,
    )
    return unsubscribe
  }, [scopeId, sessionId, streamingService, workspacePath])

  // Load history on mount
  React.useEffect(() => {
    let isMounted = true
    if (!sessionId || !scopeId) return

    const existingMessages = streamingService.getMessages(scopeId, sessionId) as TMessage[]
    if (existingMessages.length > 0) {
      setHistoryLoaded(true)
      return
    }

    persistence
      .load(scopeId, sessionId, persistenceContext)
      .then((persisted: PersistedChatSession<TMessage, TPersistence>) => {
        if (!isMounted) return

        const currentMessages = streamingService.getMessages(scopeId, sessionId) as TMessage[]
        if (currentMessages.length > 0) {
          setHistoryLoaded(true)
          return
        }

        const revived = persisted.messages?.length
          ? reviveMessages(persisted.messages as unknown as unknown[])
          : []

        // Notify Inspector-style consumer about handled call IDs
        const handledCallIds = (persisted.persistence as { handledCallIds?: string[] } | undefined)?.handledCallIds
        if (handledCallIds && handledCallIds.length > 0) {
          extras?.loadHandledCallIds?.(sessionId, handledCallIds)
        }

        // Restore engine context data (summary / context window state / checkpoint refs)
        const persistedExtras = persisted.persistence as
          | {
              latestConversationSummary?: unknown
              contextWindowState?: unknown
              checkpointRefs?: Record<string, string>
            }
          | undefined
        if (typeof streamingService.loadContextData === 'function') {
          streamingService.loadContextData(
            scopeId,
            sessionId,
            {
              latestConversationSummary: persistedExtras?.latestConversationSummary,
              contextWindowState: persistedExtras?.contextWindowState,
              checkpointRefs: persistedExtras?.checkpointRefs,
            },
            revived,
          )
        }

        if (revived.length > 0) {
          streamingService.setMessages(scopeId, sessionId, revived)
        }

        extras?.onHistoryHydrated?.({
          scopeId,
          sessionId,
          messages: revived,
          persistence: persisted.persistence,
        })
      })
      .catch(() => {
        // Failed to load chat history
      })
      .finally(() => {
        if (isMounted) {
          setHistoryLoaded(true)
        }
      })

    return () => {
      isMounted = false
    }
  }, [scopeId, sessionId, persistence, streamingService, reviveMessages, extras, persistenceContext])

  // Track handled call IDs version for save triggering
  const [handledVersion, setHandledVersion] = React.useState(0)

  // Listen for handled events to trigger saves (Inspector-style; no-op when unused)
  React.useEffect(() => {
    if (typeof window === 'undefined') return
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ chatKey?: string }>).detail
      if (detail?.chatKey === sessionId) {
        setHandledVersion((v) => v + 1)
      }
    }
    window.addEventListener('agent-review-handled', handler as EventListener)
    return () => {
      window.removeEventListener('agent-review-handled', handler as EventListener)
    }
  }, [sessionId])

  // Save history on change (debounced)
  React.useEffect(() => {
    if (!historyLoaded) return
    if (state.isStreaming) return undefined

    const messages = state.messages
    if (messages && messages.length > 0) {
      const handle = setTimeout(() => {
        const handledCallIds = extras?.getHandledCallIdsForPersistence?.(sessionId) ?? []
        const contextData =
          typeof streamingService.getDataForPersistence === 'function'
            ? streamingService.getDataForPersistence(scopeId, sessionId)
            : {}
        const generatedTitle = extras?.getTitle?.(sessionId) ?? undefined

        void persistence
          .save(
            scopeId,
            sessionId,
            {
              messages,
              persistence: {
                handledCallIds,
                title: generatedTitle,
                ...contextData,
              } as TPersistence,
            },
            persistenceContext,
          )
          .catch(() => {
            // Failed to save chat history
          })
      }, SAVE_DEBOUNCE_MS)

      return () => clearTimeout(handle)
    }
    return undefined
  }, [state.messages, state.isStreaming, state.checkpointRefsVersion, scopeId, sessionId, historyLoaded, handledVersion, persistence, streamingService, extras, persistenceContext])

  // Memoized actions
  const sendMessage = React.useCallback(
    async (input: MessageInput, options?: SendMessageOptions) => {
      await streamingService.sendMessage(scopeId, sessionId, input, options)
    },
    [scopeId, sessionId, streamingService],
  )

  const sendMessageWithPreflight = React.useCallback(
    async (input: MessageInput, options?: SendMessageWithPreflightOptions<TMessage>) => {
      await streamingService.sendMessageWithPreflight(scopeId, sessionId, input, options)
    },
    [scopeId, sessionId, streamingService],
  )

  const stop = React.useCallback(() => {
    streamingService.stop(scopeId, sessionId)
  }, [scopeId, sessionId, streamingService])

  const clearError = React.useCallback(() => {
    streamingService.clearError(scopeId, sessionId)
  }, [scopeId, sessionId, streamingService])

  const setMessages = React.useCallback(
    (messages: TMessage[]) => {
      streamingService.setMessages(scopeId, sessionId, messages)
    },
    [scopeId, sessionId, streamingService],
  )

  // Incremental agent processor — keeps state across renders for O(k)
  const processorRef = React.useRef<IncrementalAgentProcessor | null>(null)
  const lastSessionIdRef = React.useRef<string>(sessionId)

  if (lastSessionIdRef.current !== sessionId) {
    lastSessionIdRef.current = sessionId
    processorRef.current?.reset()
  }

  const agentData = React.useMemo(() => {
    if (!processorRef.current) {
      processorRef.current = new IncrementalAgentProcessor()
    }
    const events = collectAgentEvents(state.messages)
    return processorRef.current.processEvents(events, { isStreaming: state.isStreaming })
  }, [state.messages, state.isStreaming])

  React.useEffect(() => {
    if (state.messages.length === 0 && processorRef.current) {
      processorRef.current.reset()
    }
  }, [state.messages.length])

  const contextState =
    typeof streamingService.getContextState === 'function'
      ? (streamingService.getContextState(scopeId, sessionId) as ContextWindowState | null)
      : null

  return {
    messages: state.messages,
    isStreaming: state.isStreaming,
    error: state.error,
    status: state.status,
    lifecycle: state.lifecycle,
    contextState,
    sendMessage,
    sendMessageWithPreflight,
    stop,
    clearError,
    setMessages,
    agentEvents: agentData.events,
    agentItems: agentData.items,
    agentRuns: agentData.runs,
    sessionId,
  }
}
