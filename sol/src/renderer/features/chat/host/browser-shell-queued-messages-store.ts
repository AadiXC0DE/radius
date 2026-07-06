/**
 * Per-conversation queued-message store + background drainer.
 *
 * Queued messages used to live in chat-surface component state, which meant
 * they were discarded on conversation switch and only drained while the
 * composer was mounted with that conversation active. Real workflows queue a
 * message and switch tabs expecting the conversation to keep chaining turns in
 * the background — so the queue lives here, in a host-renderer module store
 * keyed by scopeId:conversationId, and this module also drains queues for
 * conversations with no mounted composer by watching the streaming session
 * state and sending through BrowserShellStreamingSessionService directly (the
 * same headless send path the chat command bridge uses).
 *
 * Coordination with the composer: a mounted composer registers itself for its
 * conversation (registerComposer) and owns that conversation's drain — its
 * send path additionally runs title generation and activity marking. The
 * background drainer only touches unregistered conversations. Both paths
 * single-flight through beginDrain/endDrain.
 *
 * Background sends intentionally skip title generation and activity marking
 * (those are host-context actions the module can't reach); the send itself,
 * persistence, and streaming all ride the normal session service path, so the
 * full transcript is there when the user switches back.
 */

import type { ChatMessageMetadata } from '@inspector/contracts'
import type { BrowserShellChatContextPayload } from '@shared/chat/contracts'

import { debugChatSend, warnChatSend } from '@renderer/features/chat/debug/chat-send-debug-log'

import { BrowserShellStreamingSessionService } from './browser-shell-streaming-session'
import type { PreparedChatSend } from './hooks/use-chat-send'

// Derive the send option/body types from the service's own method signature.
// Importing SendMessageOptions from '@inspector/chat-core' here resolves a
// second nominal instance of the same type (the dual .ts/.js package hazard)
// and fails assignability at the sendMessage call.
type ServiceSendOptions = NonNullable<Parameters<typeof BrowserShellStreamingSessionService.sendMessage>[3]>
type ServiceSendBody = NonNullable<ServiceSendOptions['body']>

/** Give up background-draining an entry after this many failed sends; a
 * returning composer clears the suspension and retries interactively. */
const MAX_BACKGROUND_SEND_ATTEMPTS = 3

export type QueuedConversationMessage = {
  id: string
  scopeId: string
  sessionId: string
  conversationId: string
  /** Display text for the composer's queue chips. */
  text: string
  /** Raw composer input, restored on "edit". */
  inputText: string
  html: string
  queuedAtMs: number
  prepared: PreparedChatSend
  /**
   * Context snapshot from queue time. Background drains stamp runtime
   * metadata and the host body from this, mirroring the composer send path
   * (use-chat-send handleSendPrepared + mergeOptionsWithHostBody).
   */
  chatContext: BrowserShellChatContextPayload
  backgroundSendAttempts: number
  /** Set once background retries are exhausted; cleared when a composer returns. */
  suspended?: boolean
}

const EMPTY_QUEUE: readonly QueuedConversationMessage[] = Object.freeze([])

function queueKey(scopeId: string, conversationId: string): string {
  return `${scopeId}:${conversationId}`
}

/**
 * Mirror of use-browser-shell-chat-session's mergeOptionsWithHostBody, typed
 * against the serializable context payload the store snapshots at queue time
 * (the hook's version is typed against the live host context, which is a
 * structurally-identical but nominally distinct type).
 */
function bodyWithChatContext(
  body: PreparedChatSend['body'],
  context: BrowserShellChatContextPayload,
): ServiceSendBody {
  return {
    ...(body as ServiceSendBody),
    model: body.model ?? context.runtime.model,
    provider: body.provider ?? context.runtime.provider,
    credentialSource: body.credentialSource ?? context.runtime.credentialSource,
    intelligenceLevel: body.intelligenceLevel ?? context.runtime.intelligenceLevel,
    speed: body.speed ?? context.runtime.speed,
    browserUrl: context.browserUrl ?? body.browserUrl,
    currentBrowserTab: context.currentBrowserTab ?? body.currentBrowserTab,
    visibleBrowserTabs: context.visibleBrowserTabs?.length ? context.visibleBrowserTabs : body.visibleBrowserTabs,
    browserViewContext: context.browserViewContext ?? body.browserViewContext,
    openBrowserTabs: context.openBrowserTabs.length > 0 ? context.openBrowserTabs : body.openBrowserTabs,
    surfaceMode: context.surfaceMode ?? body.surfaceMode,
    agentExecutionMode: body.agentExecutionMode ?? context.runtime.agentExecutionMode,
  }
}

type StreamingProbe = {
  isStreaming(scopeId: string, sessionId: string): boolean
  subscribe(scopeId: string, sessionId: string, listener: () => void): () => void
  send(entry: QueuedConversationMessage): Promise<void>
}

function defaultStreamingProbe(): StreamingProbe {
  return {
    isStreaming: (scopeId, sessionId) =>
      BrowserShellStreamingSessionService.isStreaming(scopeId, sessionId),
    subscribe: (scopeId, sessionId, listener) =>
      BrowserShellStreamingSessionService.subscribe(scopeId, sessionId, () => listener()),
    send: async (entry) => {
      const stampedRuntime = entry.prepared.runtime ?? entry.chatContext.runtime
      const input = {
        text: entry.prepared.text,
        metadata: {
          ...entry.prepared.metadata,
          provider: stampedRuntime.provider,
          model: stampedRuntime.model,
        } as ChatMessageMetadata,
      }
      await BrowserShellStreamingSessionService.sendMessage(
        entry.scopeId,
        entry.sessionId,
        input,
        { body: bodyWithChatContext(entry.prepared.body, entry.chatContext) },
        entry.chatContext.identity.cwdPath,
      )
    },
  }
}

export class BrowserShellQueuedMessagesStore {
  private readonly queues = new Map<string, readonly QueuedConversationMessage[]>()
  private readonly draining = new Set<string>()
  private readonly composerRegistrations = new Map<string, number>()
  private readonly sessionWatchers = new Map<string, () => void>()
  private readonly listeners = new Set<() => void>()
  private readonly probe: StreamingProbe
  private nextId = 0

  constructor(probe: StreamingProbe = defaultStreamingProbe()) {
    this.probe = probe
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getQueue = (scopeId: string, conversationId: string): readonly QueuedConversationMessage[] => {
    return this.queues.get(queueKey(scopeId, conversationId)) ?? EMPTY_QUEUE
  }

  enqueue(
    entry: Omit<QueuedConversationMessage, 'id' | 'queuedAtMs' | 'backgroundSendAttempts'>,
  ): QueuedConversationMessage {
    const queued: QueuedConversationMessage = {
      ...entry,
      id: `queued-${Date.now()}-${++this.nextId}`,
      queuedAtMs: Date.now(),
      backgroundSendAttempts: 0,
    }
    const key = queueKey(entry.scopeId, entry.conversationId)
    this.setQueue(key, [...this.getQueue(entry.scopeId, entry.conversationId), queued])
    this.ensureSessionWatcher(queued)
    return queued
  }

  remove(scopeId: string, conversationId: string, id: string): void {
    const key = queueKey(scopeId, conversationId)
    this.setQueue(key, this.getQueue(scopeId, conversationId).filter((entry) => entry.id !== id))
  }

  requeueFront(entry: QueuedConversationMessage): void {
    const key = queueKey(entry.scopeId, entry.conversationId)
    const rest = this.getQueue(entry.scopeId, entry.conversationId).filter((queued) => queued.id !== entry.id)
    this.setQueue(key, [entry, ...rest])
    this.ensureSessionWatcher(entry)
  }

  clearConversation(scopeId: string, conversationId: string): void {
    this.setQueue(queueKey(scopeId, conversationId), [])
  }

  /**
   * A mounted composer claims its conversation's drain: the background
   * drainer stays away while any registration is held. Returning also lifts
   * background-retry suspensions so the interactive path can retry them.
   */
  registerComposer(scopeId: string, conversationId: string): () => void {
    const key = queueKey(scopeId, conversationId)
    this.composerRegistrations.set(key, (this.composerRegistrations.get(key) ?? 0) + 1)
    const current = this.queues.get(key)
    if (current?.some((entry) => entry.suspended)) {
      this.setQueue(key, current.map((entry) => (
        entry.suspended ? { ...entry, suspended: false, backgroundSendAttempts: 0 } : entry
      )))
    }
    let released = false
    return () => {
      if (released) return
      released = true
      const count = this.composerRegistrations.get(key) ?? 0
      if (count <= 1) {
        this.composerRegistrations.delete(key)
        // The composer left with messages still queued — background takes over.
        this.maybeBackgroundDrain(key)
      } else {
        this.composerRegistrations.set(key, count - 1)
      }
    }
  }

  /** Single-flight guard shared by the composer drain and the background drain. */
  beginDrain(scopeId: string, conversationId: string): boolean {
    const key = queueKey(scopeId, conversationId)
    if (this.draining.has(key)) return false
    this.draining.add(key)
    return true
  }

  endDrain(scopeId: string, conversationId: string): void {
    this.draining.delete(queueKey(scopeId, conversationId))
  }

  private setQueue(key: string, queue: readonly QueuedConversationMessage[]): void {
    if (queue.length === 0) {
      this.queues.delete(key)
      const unwatch = this.sessionWatchers.get(key)
      if (unwatch) {
        this.sessionWatchers.delete(key)
        unwatch()
      }
    } else {
      this.queues.set(key, Object.freeze([...queue]))
    }
    for (const listener of this.listeners) listener()
  }

  /**
   * Watch the conversation's streaming state while anything is queued, so a
   * turn ending with no composer mounted still drains the queue. The session
   * service keeps streaming without listeners and notifies on every state
   * change, including the initial subscribe.
   */
  private ensureSessionWatcher(entry: QueuedConversationMessage): void {
    const key = queueKey(entry.scopeId, entry.conversationId)
    if (this.sessionWatchers.has(key)) return
    const unsubscribe = this.probe.subscribe(entry.scopeId, entry.sessionId, () => {
      this.maybeBackgroundDrain(key)
    })
    this.sessionWatchers.set(key, unsubscribe)
  }

  private maybeBackgroundDrain(key: string): void {
    if (this.composerRegistrations.has(key)) return
    const queue = this.queues.get(key)
    const next = queue?.find((entry) => !entry.suspended)
    if (!next) return
    if (this.probe.isStreaming(next.scopeId, next.sessionId)) return
    if (!this.beginDrain(next.scopeId, next.conversationId)) return

    this.remove(next.scopeId, next.conversationId, next.id)
    debugChatSend('queued-messages:background-drain-start', {
      queuedMessageId: next.id,
      scopeId: next.scopeId,
      conversationId: next.conversationId,
      queuedForMs: Date.now() - next.queuedAtMs,
      attempt: next.backgroundSendAttempts + 1,
      textLength: next.text.length,
    })
    void this.probe.send(next)
      .catch((error) => {
        const attempts = next.backgroundSendAttempts + 1
        const suspended = attempts >= MAX_BACKGROUND_SEND_ATTEMPTS
        warnChatSend('queued-messages:background-drain-failed', {
          queuedMessageId: next.id,
          scopeId: next.scopeId,
          conversationId: next.conversationId,
          attempt: attempts,
          suspended,
          reason: error instanceof Error ? error.message : String(error),
        })
        // Never drop the message: requeue it, suspended after repeated
        // failures so we stop hammering — a returning composer retries it.
        this.requeueFront({ ...next, backgroundSendAttempts: attempts, suspended })
      })
      .finally(() => {
        this.endDrain(next.scopeId, next.conversationId)
        // Chain: drain the next queued message once this turn settles (the
        // session watcher also fires on streaming-state changes; this covers
        // sends that resolve without ever flipping isStreaming).
        this.maybeBackgroundDrain(key)
      })
  }
}

export const browserShellQueuedMessagesStore = new BrowserShellQueuedMessagesStore()
