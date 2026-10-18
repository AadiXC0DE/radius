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
}

/** Page-local outbox. A timeout is unknown acceptance, so retries keep the ID. */
export class FirstChatSubmit {
  private attempt: Attempt | null = null

  constructor(private readonly retryMs = 1_000, private readonly timeoutMs = 30_000) {}

  get pendingClientMessageId(): string | undefined { return this.attempt?.payload.clientMessageId }

  clientMessageIdFor(payload: NewtabStartChatPayload): string | undefined {
    return this.attempt?.signature === this.signature(payload)
      ? this.attempt.payload.clientMessageId
      : undefined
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
    return new Promise(resolve => {
      attempt.resolve = resolve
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
        recordChatDeliveryDiagnostic('submit.ack_timeout', {
          clientMessageId: attempt.payload.clientMessageId, attempt: attempt.sends,
          elapsedMs: Date.now() - startedAt,
        })
        const result: NewtabStartChatResult = { clientMessageId: attempt.payload.clientMessageId, ok: false,
          error: 'Chat has not acknowledged this message yet. Retry to check the same request.' }
        try { attempt.onResult?.(result) } finally { resolve(result) }
      }, this.timeoutMs)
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
    if (result.ok) this.attempt = null
    else attempt.rejected = true
    const resolve = attempt.resolve
    attempt.resolve = undefined
    try { attempt.onResult?.(result) } finally { resolve?.(result) }
    return true
  }

  dispose(): void {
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
