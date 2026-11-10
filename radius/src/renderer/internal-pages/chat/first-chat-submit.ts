import type { NewtabStartChatPayload, NewtabStartChatResult } from '@shared/internal-pages/newtab-commands'
import { recordChatDeliveryDiagnostic } from '@shared/observability/chat-delivery-diagnostics'

/** Text equality alone misses rich edits, such as changing a link's target. */
export function matchesSubmittedChatDraft(
  current: { text: string; html: string },
  submitted: { text: string; html: string },
): boolean {
  return current.text.trim() === submitted.text.trim()
    && current.html.trim() === submitted.html.trim()
}

type Attempt = {
  payload: NewtabStartChatPayload & { clientMessageId: string }
  signature: string
  rejected?: boolean
  resolve?: (result: NewtabStartChatResult) => void
  retry?: ReturnType<typeof setInterval>
  timeout?: ReturnType<typeof setTimeout>
  onResult?: (result: NewtabStartChatResult) => void
  startedAt?: number
  sends?: number
  turnObserved?: boolean
}

/** Page-local outbox. A timeout is unknown acceptance, so retries keep the ID. */
export class FirstChatSubmit {
  private attempt: Attempt | null = null
  private starting = false
  private startingTimeout?: ReturnType<typeof setTimeout>
  private readonly listeners = new Set<() => void>()

  constructor(private readonly retryMs = 1_000, private readonly timeoutMs = 30_000) {}

  readonly getIsStarting = (): boolean => this.starting
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Queue acceptance is not yet a live surface. Keep startup busy across it. */
  finishStarting(): void {
    if (this.attempt) this.attempt.turnObserved = true
    this.setStarting(false)
  }

  private setStarting(starting: boolean): void {
    if (!starting) {
      clearTimeout(this.startingTimeout)
      this.startingTimeout = undefined
    }
    if (this.starting === starting) return
    this.starting = starting
    for (const listener of this.listeners) listener()
  }

  get pendingClientMessageId(): string | undefined { return this.attempt?.payload.clientMessageId }

  clientMessageIdFor(payload: NewtabStartChatPayload): string | undefined {
    return this.attempt?.signature === this.signature(payload)
      ? this.attempt.payload.clientMessageId
      : undefined
  }

  reconcile(confirmedIds: ReadonlySet<string>, chatId: string, browserTabId: number): boolean {
    const clientMessageId = this.pendingClientMessageId
    if (!clientMessageId || !confirmedIds.has(clientMessageId)) return false
    return this.settle({ clientMessageId, ok: true, chatId, browserTabId })
  }

  private signature(payload: NewtabStartChatPayload): string {
    return JSON.stringify({ ...payload, clientMessageId: undefined })
  }

  /** Recovery replays the outbox, independently of newer composer contents. */
  retry(post: (payload: NewtabStartChatPayload) => void): Promise<NewtabStartChatResult> | null {
    const attempt = this.attempt
    if (!attempt || attempt.resolve) return null
    return this.submit(attempt.payload, post, attempt.onResult)
  }

  submit(
    payload: NewtabStartChatPayload & { clientMessageId: string },
    post: (payload: NewtabStartChatPayload) => void,
    onResult?: (result: NewtabStartChatResult) => void,
    onHandoff?: () => void,
  ): Promise<NewtabStartChatResult> {
    const signature = this.signature(payload)
    if (this.attempt?.rejected && this.attempt.signature !== signature) this.attempt = null
    if (this.attempt && this.attempt.signature !== signature) {
      return Promise.resolve({ clientMessageId: payload.clientMessageId, ok: false,
        error: 'The previous message has not been acknowledged. Retry it before sending a different message.' })
    }
    const attempt = this.attempt ?? { payload, signature }
    if (attempt.resolve) throw new Error('A first message is already awaiting acceptance.')
    this.attempt = attempt
    attempt.onResult = onResult
    attempt.rejected = false
    const startedAt = Date.now()
    attempt.startedAt = startedAt
    attempt.sends = 0
    recordChatDeliveryDiagnostic('submit.started', { clientMessageId: attempt.payload.clientMessageId })
    return new Promise((resolve, reject) => {
      attempt.resolve = resolve
      // Release the submitted composer only on handoff. Retries replay the
      // saved payload without touching input entered since that handoff.
      try { onHandoff?.() } catch (error) {
        attempt.resolve = undefined
        reject(error)
        return
      }
      const send = () => {
        attempt.sends = (attempt.sends ?? 0) + 1
        if (attempt.sends === 2) recordChatDeliveryDiagnostic('submit.retry', {
          clientMessageId: attempt.payload.clientMessageId, attempt: attempt.sends,
          elapsedMs: Date.now() - startedAt,
        })
        try { post(attempt.payload) } catch { /* Retain the outbox across bridge readiness. */ }
      }
      attempt.retry = setInterval(send, this.retryMs)
      attempt.timeout = setTimeout(() => {
        this.clearTimers(attempt)
        attempt.resolve = undefined
        this.setStarting(false)
        recordChatDeliveryDiagnostic('submit.ack_timeout', {
          clientMessageId: attempt.payload.clientMessageId, attempt: attempt.sends,
          elapsedMs: Date.now() - startedAt,
        })
        const result: NewtabStartChatResult = { clientMessageId: attempt.payload.clientMessageId, ok: false,
          error: 'Chat has not acknowledged this message yet. Retry to check the same request.' }
        try { attempt.onResult?.(result) } finally { resolve(result) }
      }, this.timeoutMs)
      this.setStarting(!attempt.turnObserved)
      send()
    })
  }

  settle(result: NewtabStartChatResult): boolean {
    const attempt = this.attempt
    if (!attempt || result.clientMessageId !== attempt.payload.clientMessageId) return false
    this.clearTimers(attempt)
    recordChatDeliveryDiagnostic(result.ok ? 'submit.accepted' : 'submit.rejected', {
      clientMessageId: result.clientMessageId, attempt: attempt.sends,
      elapsedMs: Date.now() - (attempt.startedAt ?? Date.now()),
      ...(result.ok ? { browserTabId: result.browserTabId, conversationId: result.chatId } : {}),
    })
    // An explicit failure permits editing, but unchanged retries reuse the
    // same host transaction (including a conversation created before failure).
    this.setStarting(result.ok && !attempt.turnObserved)
    // Acceptance and live attachment are separate. Bound the latter so a
    // missed lifecycle observation cannot lock the composer indefinitely.
    if (result.ok && this.starting) {
      clearTimeout(this.startingTimeout)
      this.startingTimeout = setTimeout(() => {
        this.setStarting(false)
        recordChatDeliveryDiagnostic('submit.start_timeout', {
          clientMessageId: result.clientMessageId, conversationId: result.chatId,
          browserTabId: result.browserTabId, reason: 'accepted_without_surface_activity',
          elapsedMs: Date.now() - (attempt.startedAt ?? Date.now()),
        })
      }, this.timeoutMs)
      this.startingTimeout.unref?.()
    }
    if (result.ok) this.attempt = null
    else attempt.rejected = true
    const resolve = attempt.resolve
    attempt.resolve = undefined
    try { attempt.onResult?.(result) } finally { resolve?.(result) }
    return true
  }

  dispose(): void {
    this.setStarting(false)
    const attempt = this.attempt
    if (!attempt) return
    this.clearTimers(attempt)
    this.attempt = null
    attempt.resolve?.({ clientMessageId: attempt.payload.clientMessageId, ok: false,
      error: 'The chat surface closed before acceptance.' })
  }

  private clearTimers(attempt: Attempt): void {
    clearInterval(attempt.retry)
    clearTimeout(attempt.timeout)
  }
}
