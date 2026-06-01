const MAX_BACKOFF_MS = 30_000;
/**
 * Computes exponential backoff delay: baseDelay * 2^attempt, capped at MAX_BACKOFF_MS.
 */
export function getRetryDelay(baseDelayMs, attempt) {
    return Math.min(baseDelayMs * Math.pow(2, attempt), MAX_BACKOFF_MS);
}
/**
 * Whether the error should be auto-retried given the current attempt count.
 */
export function shouldAutoRetry(classified, attemptCount) {
    return classified.autoRetry && attemptCount < classified.autoRetryMaxAttempts;
}
/**
 * For network errors: schedules a one-time retry when the browser comes back online.
 * Returns a cleanup function to remove the listener.
 */
export function retryOnReconnect(callback) {
    const handler = () => {
        callback();
        window.removeEventListener('online', handler);
    };
    window.addEventListener('online', handler);
    return () => window.removeEventListener('online', handler);
}
/**
 * Schedules a delayed retry with a timer. Returns a cleanup function to cancel.
 */
export function scheduleRetry(delayMs, callback) {
    const id = setTimeout(callback, delayMs);
    return () => clearTimeout(id);
}
