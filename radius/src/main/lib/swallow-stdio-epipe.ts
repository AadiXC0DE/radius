/**
 * Swallow closed-terminal errors on stdout/stderr.
 *
 * When the user presses Ctrl+C in the terminal that launched `make dev`,
 * the parent shell tears down before the Electron main process finishes
 * its own shutdown. Any subsequent `console.log` / `console.error` (e.g.
 * the `window.on('closed')` log in `create-browser-window.ts`) writes to
 * a closed pipe and Node turns EPIPE (pipe) or EIO (PTY) into an uncaught exception that
 * Electron then surfaces as a popup.
 *
 * Installing an `error` listener on each stream lets Node emit the failure
 * as an event instead of throwing. We deliberately rethrow anything else
 * so a real stream failure still surfaces.
 */
function ignoreClosedOutput(stream: NodeJS.WriteStream): void {
  stream.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EPIPE' || error.code === 'EIO') return
    throw error
  })
}

ignoreClosedOutput(process.stdout)
ignoreClosedOutput(process.stderr)
