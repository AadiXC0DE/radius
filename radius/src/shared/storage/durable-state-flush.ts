/**
 * Renderer → main: flush the sender's DOM storage to disk now.
 *
 * Chromium batches localStorage commits for five seconds. State the app must
 * not lose on a crash or hard kill (the chat host's conversations live in the
 * host renderer's localStorage) asks main to flush right after it persists,
 * and main flushes every window session again before quitting.
 */
export const DURABLE_STATE_FLUSH_CHANNEL = 'browser-shell:durable-state:flush'
