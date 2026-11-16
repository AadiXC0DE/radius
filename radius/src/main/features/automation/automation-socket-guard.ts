import type { Socket } from 'node:net'

/**
 * Keep a client that goes away from taking the app down.
 *
 * A write to a connection whose peer has closed makes the socket emit `error`
 * (EPIPE or ECONNRESET). A socket without an `error` listener rethrows that as
 * an uncaught exception, which ends the main process: on 2026-11-16 an eval
 * runner gave up on a slow request and closed its connection, and the whole
 * browser exited when the response was written.
 */
export function guardAutomationSocket(
  socket: Socket,
  log: (message: string) => void = (message) => console.warn(message),
): void {
  socket.on('error', (error: NodeJS.ErrnoException) => {
    log(`[browser-shell:automation] client connection failed (${error.code ?? error.message}); closing it`)
    socket.destroy()
  })
}
