import type { ClassifiedChatError } from './chat-error-classifier'

const MAX_BACKOFF_MS = 30_000

export interface RetryState {
  attemptCount: number
  isWaiting: boolean
  nextRetryMs: number | null
}

/**
 * Computes exponential backoff delay: baseDelay * 2^attempt, capped at MAX_BACKOFF_MS.
 */
export function getRetryDelay(baseDelayMs: number, attempt: number): number {
  return Math.min(baseDelayMs * Math.pow(2, attempt), MAX_BACKOFF_MS)
}

/**
 * Whether the error should be auto-retried given the current attempt count.
 */
export function shouldAutoRetry(classified: ClassifiedChatError, attemptCount: number): boolean {
  return classified.autoRetry && attemptCount < classified.autoRetryMaxAttempts
}

/**
 * For network errors: schedules a one-time retry when the browser comes back online.
 * Returns a cleanup function to remove the listener.
 */
export function retryOnReconnect(callback: () => void): () => void {
  const handler = () => {
    callback()
    window.removeEventListener('online', handler)
  }
  window.addEventListener('online', handler)
  return () => window.removeEventListener('online', handler)
}

/**
 * Schedules a delayed retry with a timer. Returns a cleanup function to cancel.
 */
export function scheduleRetry(
  delayMs: number,
  callback: () => void,
): () => void {
  const id = setTimeout(callback, delayMs)
  return () => clearTimeout(id)
}
