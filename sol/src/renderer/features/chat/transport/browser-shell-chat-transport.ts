import type { ChatAttachment, ChatMessage, ChatRequest, ChatTransport, UIMessageChunk } from '@inspector/contracts'
import {
  solAgentEventObserverRegistry,
  type CanonicalSolAgentEvent,
} from '@inspector/chat-core'
import type {
  BrowserShellChatEndPayload,
} from '@shared/chat/contracts'

import { getBrowserShellChatContext } from '../host/browser-shell-chat-context-registry'
import { browserShellSolTurnStore } from '../host/browser-shell-sol-turn-store'
import { resolveChatRequestActiveTurnIndex } from './chat-turn-index'

interface AsyncChunkQueue<T> {
  push(chunk: T): void
  finish(): void
  fail(error: Error): void
  iterable: AsyncIterable<T>
}

function createAsyncChunkQueue<T>(): AsyncChunkQueue<T> {
  const chunks: T[] = []
  const waiters: Array<() => void> = []
  let readIndex = 0
  let finished = false
  let failure: Error | null = null

  const wake = () => {
    const pending = waiters.splice(0, waiters.length)
    for (const waiter of pending) waiter()
  }

  return {
    push(chunk) {
      if (finished || failure) return
      chunks.push(chunk)
      wake()
    },
    finish() {
      if (finished || failure) return
      finished = true
      wake()
    },
    fail(error) {
      if (finished || failure) return
      failure = error
      wake()
    },
    iterable: {
      async *[Symbol.asyncIterator]() {
        while (true) {
          if (readIndex < chunks.length) {
            yield chunks[readIndex++] as T
            if (readIndex > 512 && readIndex * 2 > chunks.length) {
              chunks.splice(0, readIndex)
              readIndex = 0
            }
            continue
          }
          if (failure) throw failure
          if (finished) return
          await new Promise<void>((resolve) => waiters.push(resolve))
        }
      },
    },
  }
}

function encodeSseChunk(chunk: UIMessageChunk<ChatMessage>): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(chunk)}\n\n`)
}

function buildResponseFromChunks(chunks: AsyncIterable<UIMessageChunk<ChatMessage>>): Response {
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const chunk of chunks) {
          controller.enqueue(encodeSseChunk(chunk))
        }
        controller.close()
      } catch (error) {
        controller.error(error)
      }
    },
  })
  return new Response(body, {
    status: 200,
    statusText: 'OK',
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
  })
}

function extractChatTitle(request: ChatRequest<ChatMessage>): string | undefined {
  for (const message of request.messages ?? []) {
    if (message.role !== 'user') continue
    const text = (message.parts ?? [])
      .filter(
        (part): part is { type: 'text'; text: string } =>
          (part as { type?: unknown })?.type === 'text' &&
          typeof (part as { text?: unknown })?.text === 'string',
      )
      .map((part) => part.text)
      .join(' ')
      .trim()
    if (text) return text.slice(0, 80)
  }
  return undefined
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

type SolSteerImage = { type: 'image'; data: string; mimeType: string }

type ActiveTurnControl = {
  turnId: string
  requestId: string
  steer: (request: { text: string; message: ChatMessage; images?: SolSteerImage[] }) => Promise<void>
}

const activeTurnControls = new Map<string, ActiveTurnControl>()

function activeTurnControlKey(scopeId: string, sessionId: string): string {
  return `${scopeId}::${sessionId}`
}

function imageAttachmentToSteerImage(attachment: ChatAttachment): SolSteerImage | null {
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

export async function steerActiveBrowserShellChatTurn({
  scopeId,
  sessionId,
  text,
  message,
  imageAttachments,
}: {
  scopeId: string
  sessionId: string
  text: string
  message: ChatMessage
  imageAttachments?: ChatAttachment[]
}): Promise<boolean> {
  const control = activeTurnControls.get(activeTurnControlKey(scopeId, sessionId))
  if (!control) return false
  const images = imageAttachments
    ?.map(imageAttachmentToSteerImage)
    .filter((image): image is SolSteerImage => Boolean(image))
  await control.steer({
    text,
    message,
    ...(images?.length ? { images } : {}),
  })
  return true
}

function createAbortError(): Error {
  const error = new Error('Aborted')
  error.name = 'AbortError'
  return error
}

const TURN_RESUME_POLL_INTERVAL_MS = 2_000

function withRuntimeRequestFields(
  request: ChatRequest<ChatMessage>,
  context: NonNullable<ReturnType<typeof getBrowserShellChatContext>>,
): ChatRequest<ChatMessage> {
  return {
    ...request,
    cwdPath: context.identity.cwdPath ?? request.cwdPath,
    model: context.runtime.model,
    provider: context.runtime.provider,
    intelligenceLevel: context.runtime.intelligenceLevel,
    speed: context.runtime.speed,
    browserUrl: request.browserUrl ?? context.browserUrl,
    currentBrowserTab: request.currentBrowserTab ?? context.currentBrowserTab,
    openBrowserTabs: request.openBrowserTabs?.length ? request.openBrowserTabs : context.openBrowserTabs,
    agentExecutionMode: context.runtime.agentExecutionMode,
  } as ChatRequest<ChatMessage>
}

export const browserShellChatTransport: ChatTransport<ChatRequest<ChatMessage>> = {
  async send(request, options) {
    const chunks = await this.sendEvents?.(request, options)
    if (!chunks) {
      return new Response(JSON.stringify({ error: { message: 'Missing direct chat event transport' } }), { status: 500 })
    }
    return buildResponseFromChunks(chunks)
  },

  async sendEvents(request, options): Promise<AsyncIterable<UIMessageChunk<ChatMessage>>> {
    const sessionId = request.id
    if (!sessionId) {
      throw new Error('Missing chat session id')
    }

    const context = getBrowserShellChatContext(request.scopeId, sessionId)
    if (!context) {
      throw new Error('Missing browser-shell chat host context')
    }

    const requestId = `chat-${Date.now()}-${Math.random().toString(36).slice(2)}`
    const sendStartedAt = nowMs()
    const queue = createAsyncChunkQueue<UIMessageChunk<ChatMessage>>()

    let turnId: string | null = null
    let activeRequestId = requestId
    let lastSeq = 0
    const seenEventIds = new Set<string>()
    const startedTextSegments = new Set<string>()
    const deltaTextBySegment = new Map<string, string>()
    let offEvents: (() => void) | undefined
    let offEnd: (() => void) | undefined
    let resumePollTimer: ReturnType<typeof setInterval> | undefined
    let resumeInFlight = false
    let finished = false
    let aborted = false
    let processing = Promise.resolve()
    let pendingEvents: CanonicalSolAgentEvent[] = []
    let flushScheduled = false
    const controlKey = activeTurnControlKey(context.identity.scopeId, sessionId)
    let abortListener: (() => void) | undefined

    const pushAssistantTextCompatibilityChunk = (event: CanonicalSolAgentEvent) => {
      if (event.kind !== 'message.delta' && event.kind !== 'message.completed') return
      const id = typeof event.payload.itemId === 'string'
        ? event.payload.itemId
        : event.parentId ?? event.eventId
      const text = typeof event.payload.text === 'string' ? event.payload.text : ''
      if (!startedTextSegments.has(id)) {
        startedTextSegments.add(id)
        queue.push({ type: 'text-start', id })
      }
      const pushedText = deltaTextBySegment.get(id) ?? ''
      const nextDelta = text && text.startsWith(pushedText) ? text.slice(pushedText.length) : text
      if (event.kind === 'message.delta') {
        if (nextDelta) {
          deltaTextBySegment.set(id, `${pushedText}${nextDelta}`)
          queue.push({ type: 'text-delta', id, delta: nextDelta })
        }
        return
      }
      if (nextDelta) {
        deltaTextBySegment.set(id, `${pushedText}${nextDelta}`)
        queue.push({ type: 'text-delta', id, delta: nextDelta })
      }
      queue.push({ type: 'text-end', id })
    }

    const processCanonicalEvents = async (events: CanonicalSolAgentEvent[]): Promise<void> => {
      if (aborted) return
      const ordered = events.slice().sort((a, b) => a.seq - b.seq)
      const acceptedEvents: CanonicalSolAgentEvent[] = []
      for (const event of ordered) {
        if (aborted) return
        if (seenEventIds.has(event.eventId)) continue
        if (event.seq > lastSeq + 1 && turnId) {
          const replay = await window.browserShell.chatTurnResume({ turnId, afterSeq: lastSeq })
          if (replay.ok && replay.events.length > 0) {
            await processCanonicalEvents(replay.events)
          }
          if (aborted) return
          if (event.seq <= lastSeq || seenEventIds.has(event.eventId)) continue
        }

        seenEventIds.add(event.eventId)
        lastSeq = Math.max(lastSeq, event.seq)
        acceptedEvents.push(event)
        solAgentEventObserverRegistry.notify(event, { source: 'renderer' })
        pushAssistantTextCompatibilityChunk(event)
      }
      if (acceptedEvents.length > 0 && turnId) {
        browserShellSolTurnStore.applyEvents({
          scopeId: context.identity.scopeId,
          sessionId,
          turnId,
          events: acceptedEvents,
          isStreaming: true,
        })
      }
    }

    const enqueueCanonicalEvents = (events: CanonicalSolAgentEvent[]) => {
      if (aborted || events.length === 0) return
      processing = processing.then(() => processCanonicalEvents(events))
    }

    const flushPendingEvents = (all = false) => {
      flushScheduled = false
      if (pendingEvents.length === 0) return
      do {
        const chunk = pendingEvents.splice(0, 50)
        enqueueCanonicalEvents(chunk)
      } while (all && pendingEvents.length > 0)
      if (!all && pendingEvents.length > 0) schedulePendingFlush()
    }

    const schedulePendingFlush = () => {
      if (flushScheduled) return
      if (pendingEvents.length >= 50) {
        flushPendingEvents()
        return
      }
      flushScheduled = true
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => flushPendingEvents())
      } else {
        setTimeout(() => flushPendingEvents(), 16)
      }
    }

    const queueCanonicalEvents = (events: CanonicalSolAgentEvent[]) => {
      if (aborted || finished || events.length === 0) return
      pendingEvents.push(...events)
      schedulePendingFlush()
    }

    const clearResumePoll = () => {
      if (!resumePollTimer) return
      clearInterval(resumePollTimer)
      resumePollTimer = undefined
    }

    const detachTurnListeners = () => {
      clearResumePoll()
      offEvents?.()
      offEvents = undefined
      offEnd?.()
      offEnd = undefined
      activeTurnControls.delete(controlKey)
      if (abortListener && options?.signal) {
        options.signal.removeEventListener('abort', abortListener)
        abortListener = undefined
      }
    }

    const resumeFromJournal = async () => {
      if (!turnId || finished || resumeInFlight) return
      resumeInFlight = true
      try {
        const replay = await window.browserShell.chatTurnResume({ turnId, afterSeq: lastSeq })
        if (!replay.ok) return
        if (replay.events.length > 0) queueCanonicalEvents(replay.events)
        if (replay.end) finishFromPayload(replay.end)
      } catch (error) {
        console.warn(
          '[browser-shell-chat-transport] failed to resume chat turn',
          error instanceof Error ? error.message : String(error),
        )
      } finally {
        resumeInFlight = false
      }
    }

    const startResumePoll = () => {
      clearResumePoll()
      resumePollTimer = setInterval(() => {
        void resumeFromJournal()
      }, TURN_RESUME_POLL_INTERVAL_MS)
    }

    const finishFromPayload = (payload: BrowserShellChatEndPayload) => {
      if (finished) return
      finished = true
      detachTurnListeners()
      flushPendingEvents(true)
      void processing.then(() => {
        if (turnId) {
          browserShellSolTurnStore.endTurn({
            scopeId: context.identity.scopeId,
            sessionId,
            turnId,
            end: payload,
          })
        }
        if (payload.ok) {
          queue.push({ type: 'finish' })
          queue.finish()
        } else {
          queue.fail(new Error(payload.message ?? `Chat run ${payload.reason ?? 'failed'}`))
        }
      })
    }

    const installTurnListeners = (id: string) => {
      offEvents = window.browserShell.onChatTurnEvents(id, (payload) => {
        queueCanonicalEvents(payload.events)
      })
      offEnd = window.browserShell.onChatTurnEnd(id, finishFromPayload)
    }

    const cancelTurn = () => {
      if (turnId) window.browserShell.chatTurnCancel({ turnId, requestId: activeRequestId })
      else window.browserShell.chatTurnCancel({ requestId: activeRequestId })
    }

    const endAbortedTurnInStore = () => {
      if (!turnId) return
      browserShellSolTurnStore.endTurn({
        scopeId: context.identity.scopeId,
        sessionId,
        turnId,
        end: { ok: false, reason: 'aborted' },
      })
    }

    const abortTurn = () => {
      cancelTurn()
      if (finished) return
      aborted = true
      finished = true
      pendingEvents = []
      endAbortedTurnInStore()
      detachTurnListeners()
      queue.fail(createAbortError())
    }

    if (options?.signal) {
      if (options.signal.aborted) {
        cancelTurn()
        throw createAbortError()
      }
      abortListener = abortTurn
      options.signal.addEventListener('abort', abortListener, { once: true })
    }

    const startResult = await window.browserShell.chatTurnStart({
      requestId,
      conversationId: context.identity.conversationId,
      sessionId,
      chatTitle: extractChatTitle(request),
      context,
      request: withRuntimeRequestFields(request, context),
    })

    if (!startResult.ok) {
      detachTurnListeners()
      if (finished || options?.signal?.aborted) {
        throw createAbortError()
      }
      throw new Error(startResult.error ?? 'Failed to start chat runtime')
    }
    if (!startResult.turnId) {
      detachTurnListeners()
      if (finished || options?.signal?.aborted) {
        throw createAbortError()
      }
      throw new Error('Chat turn did not return a turn id')
    }

    const activeTurnId = startResult.turnId
    activeRequestId = startResult.requestId ?? requestId
    turnId = activeTurnId
    activeTurnControls.set(controlKey, {
      turnId: activeTurnId,
      requestId: activeRequestId,
      steer: async ({ text, message, images }) => {
        queue.push({ type: 'append-message', message })
        const response = await window.browserShell.chatTurnSteer({
          turnId: activeTurnId,
          requestId: activeRequestId,
          message: text,
          ...(images?.length ? { images } : {}),
        })
        if (!response.ok) {
          throw new Error(response.error ?? 'Failed to steer chat turn')
        }
      },
    })
    if (finished || options?.signal?.aborted) {
      cancelTurn()
      throw createAbortError()
    }
    browserShellSolTurnStore.beginTurn({
      scopeId: context.identity.scopeId,
      sessionId,
      turnId: activeTurnId,
      requestId: activeRequestId,
      activeTurnIndex: resolveChatRequestActiveTurnIndex(request),
      sendStartedAt,
    })
    installTurnListeners(turnId)
    startResumePoll()
    if (finished || options?.signal?.aborted) {
      throw createAbortError()
    }
    queueCanonicalEvents(startResult.events ?? [])
    const continued = await window.browserShell.chatTurnContinue({ turnId })
    if (finished || options?.signal?.aborted) {
      throw createAbortError()
    }
    if (!continued.ok) {
      detachTurnListeners()
      throw new Error(continued.error ?? 'Failed to continue chat turn')
    }

    return queue.iterable
  },
}
