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
import * as React from 'react';
import { collectAgentEvents, IncrementalAgentProcessor, } from '@inspector/chat-core';
const SAVE_DEBOUNCE_MS = 100;
const defaultReviver = (messages) => messages.map((msg) => {
    const rawCreatedAt = msg.createdAt;
    return {
        ...msg,
        createdAt: rawCreatedAt ? new Date(rawCreatedAt) : undefined,
    };
});
export function useChatSession({ scopeId, sessionId, streamingService, persistence, workspacePath, persistenceContext, extras, }) {
    const reviveMessages = extras?.reviveMessages ?? (defaultReviver);
    // Local state synced from service
    const [state, setState] = React.useState(() => {
        const session = streamingService.getSession(scopeId, sessionId);
        return (session?.state ??
            {
                messages: [],
                isStreaming: false,
                error: null,
                status: 'ready',
                lifecycle: { phase: 'idle', kind: null, activeTurnIndex: null },
                ttftMetrics: null,
                checkpointRefsVersion: 0,
            });
    });
    const [historyLoaded, setHistoryLoaded] = React.useState(false);
    // Subscribe to service updates
    React.useEffect(() => {
        const unsubscribe = streamingService.subscribe(scopeId, sessionId, (newState) => {
            setState({ ...newState });
        }, workspacePath);
        return unsubscribe;
    }, [scopeId, sessionId, streamingService, workspacePath]);
    // Load history on mount
    React.useEffect(() => {
        let isMounted = true;
        if (!sessionId || !scopeId)
            return;
        const existingMessages = streamingService.getMessages(scopeId, sessionId);
        if (existingMessages.length > 0) {
            setHistoryLoaded(true);
            return;
        }
        persistence
            .load(scopeId, sessionId, persistenceContext)
            .then((persisted) => {
            if (!isMounted)
                return;
            const currentMessages = streamingService.getMessages(scopeId, sessionId);
            if (currentMessages.length > 0) {
                setHistoryLoaded(true);
                return;
            }
            const revived = persisted.messages?.length
                ? reviveMessages(persisted.messages)
                : [];
            // Notify Inspector-style consumer about handled call IDs
            const handledCallIds = persisted.persistence?.handledCallIds;
            if (handledCallIds && handledCallIds.length > 0) {
                extras?.loadHandledCallIds?.(sessionId, handledCallIds);
            }
            // Restore engine context data (summary / context window state / checkpoint refs)
            const persistedExtras = persisted.persistence;
            if (typeof streamingService.loadContextData === 'function') {
                streamingService.loadContextData(scopeId, sessionId, {
                    latestConversationSummary: persistedExtras?.latestConversationSummary,
                    contextWindowState: persistedExtras?.contextWindowState,
                    checkpointRefs: persistedExtras?.checkpointRefs,
                }, revived);
            }
            if (revived.length > 0) {
                streamingService.setMessages(scopeId, sessionId, revived);
            }
            extras?.onHistoryHydrated?.({
                scopeId,
                sessionId,
                messages: revived,
                persistence: persisted.persistence,
            });
        })
            .catch(() => {
            // Failed to load chat history
        })
            .finally(() => {
            if (isMounted) {
                setHistoryLoaded(true);
            }
        });
        return () => {
            isMounted = false;
        };
    }, [scopeId, sessionId, persistence, streamingService, reviveMessages, extras, persistenceContext]);
    // Track handled call IDs version for save triggering
    const [handledVersion, setHandledVersion] = React.useState(0);
    // Listen for handled events to trigger saves (Inspector-style; no-op when unused)
    React.useEffect(() => {
        if (typeof window === 'undefined')
            return;
        const handler = (event) => {
            const detail = event.detail;
            if (detail?.chatKey === sessionId) {
                setHandledVersion((v) => v + 1);
            }
        };
        window.addEventListener('agent-review-handled', handler);
        return () => {
            window.removeEventListener('agent-review-handled', handler);
        };
    }, [sessionId]);
    // Save history on change (debounced)
    React.useEffect(() => {
        if (!historyLoaded)
            return;
        if (state.isStreaming)
            return undefined;
        const messages = state.messages;
        if (messages && messages.length > 0) {
            const handle = setTimeout(() => {
                const handledCallIds = extras?.getHandledCallIdsForPersistence?.(sessionId) ?? [];
                const contextData = typeof streamingService.getDataForPersistence === 'function'
                    ? streamingService.getDataForPersistence(scopeId, sessionId)
                    : {};
                const generatedTitle = extras?.getTitle?.(sessionId) ?? undefined;
                void persistence
                    .save(scopeId, sessionId, {
                    messages,
                    persistence: {
                        handledCallIds,
                        title: generatedTitle,
                        ...contextData,
                    },
                }, persistenceContext)
                    .catch(() => {
                    // Failed to save chat history
                });
            }, SAVE_DEBOUNCE_MS);
            return () => clearTimeout(handle);
        }
        return undefined;
    }, [state.messages, state.isStreaming, state.checkpointRefsVersion, scopeId, sessionId, historyLoaded, handledVersion, persistence, streamingService, extras, persistenceContext]);
    // Memoized actions
    const sendMessage = React.useCallback(async (input, options) => {
        await streamingService.sendMessage(scopeId, sessionId, input, options);
    }, [scopeId, sessionId, streamingService]);
    const sendMessageWithPreflight = React.useCallback(async (input, options) => {
        await streamingService.sendMessageWithPreflight(scopeId, sessionId, input, options);
    }, [scopeId, sessionId, streamingService]);
    const stop = React.useCallback(() => {
        streamingService.stop(scopeId, sessionId);
    }, [scopeId, sessionId, streamingService]);
    const clearError = React.useCallback(() => {
        streamingService.clearError(scopeId, sessionId);
    }, [scopeId, sessionId, streamingService]);
    const setMessages = React.useCallback((messages) => {
        streamingService.setMessages(scopeId, sessionId, messages);
    }, [scopeId, sessionId, streamingService]);
    // Incremental agent processor — keeps state across renders for O(k)
    const processorRef = React.useRef(null);
    const lastSessionIdRef = React.useRef(sessionId);
    if (lastSessionIdRef.current !== sessionId) {
        lastSessionIdRef.current = sessionId;
        processorRef.current?.reset();
    }
    const agentData = React.useMemo(() => {
        if (!processorRef.current) {
            processorRef.current = new IncrementalAgentProcessor();
        }
        const events = collectAgentEvents(state.messages);
        return processorRef.current.processEvents(events, { isStreaming: state.isStreaming });
    }, [state.messages, state.isStreaming]);
    React.useEffect(() => {
        if (state.messages.length === 0 && processorRef.current) {
            processorRef.current.reset();
        }
    }, [state.messages.length]);
    const contextState = typeof streamingService.getContextState === 'function'
        ? streamingService.getContextState(scopeId, sessionId)
        : null;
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
    };
}
