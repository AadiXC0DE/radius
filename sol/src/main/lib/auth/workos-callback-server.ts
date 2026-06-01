import * as http from 'node:http'
import { execFileSync } from 'node:child_process'

import { LOOPBACK_AUTH_PATH, LOOPBACK_AUTH_PORT } from './workos-config'

// Loopback HTTP server that catches the WorkOS AuthKit redirect after
// the user authorizes in the system browser. We ship the OAuth flow
// through the loopback URI (`http://127.0.0.1:19848/auth/callback`)
// because that's the only redirect the WorkOS app config allow-lists
// for desktop clients without requiring a custom protocol scheme
// registration. Mirrors `inspector/app/lib/main/auth-deep-links.ts`.

export interface WorkOSCallbackPayload {
  success: boolean
  code?: string
  state?: string
  error?: string
}

type CallbackHandler = (payload: WorkOSCallbackPayload) => void

let server: http.Server | null = null
let starting = false
let lastBindError: { code?: string; message: string; holders: PortHolder[] } | null = null
const handlers = new Set<CallbackHandler>()

interface PortHolder {
  pid: number
  command: string
}

/**
 * Best-effort lookup of which process is holding the loopback port.
 * macOS/Linux only — relies on `lsof`. Returns `[]` if `lsof` isn't
 * available or doesn't find anything (which means EADDRINUSE may be a
 * different cause, e.g. firewall/permission issues).
 */
function findPortHolders(port: number): PortHolder[] {
  try {
    const output = execFileSync('lsof', ['-nP', '-iTCP:' + port, '-sTCP:LISTEN', '-Fpc'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const holders: PortHolder[] = []
    let currentPid: number | null = null
    for (const line of output.split('\n')) {
      if (line.startsWith('p')) {
        currentPid = Number(line.slice(1))
      } else if (line.startsWith('c') && currentPid !== null) {
        holders.push({ pid: currentPid, command: line.slice(1) })
        currentPid = null
      }
    }
    return holders
  } catch {
    return []
  }
}

/** Most recent server bind error, if any. Used by login to surface
 *  detailed diagnostics in the error dialog instead of a generic message. */
export function getWorkOSCallbackServerLastError(): {
  code?: string
  message: string
  holders: PortHolder[]
} | null {
  return lastBindError
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function dispatch(payload: WorkOSCallbackPayload): void {
  for (const handler of handlers) {
    try {
      handler(payload)
    } catch {
      // Handlers must not throw across the boundary.
    }
  }
}

/**
 * Subscribe to OAuth callbacks. Returns an unsubscribe function. Login
 * orchestration registers a one-shot handler keyed on the state token
 * it generated, so duplicate or stale callbacks are ignored upstream.
 */
export function onWorkOSCallback(handler: CallbackHandler): () => void {
  handlers.add(handler)
  return () => handlers.delete(handler)
}

/**
 * Start the callback server. Idempotent. Failures (e.g. port in use
 * because the inspector desktop app is also running) are surfaced via
 * console only — login attempts will reject with a clear error if the
 * server isn't listening when the callback would arrive.
 */
export function startWorkOSCallbackServer(): void {
  if (server || starting) return
  starting = true

  try {
    server = http.createServer((req, res) => {
      try {
        const url = new URL(req.url || '/', `http://127.0.0.1:${LOOPBACK_AUTH_PORT}`)

        if (req.method !== 'GET' || url.pathname !== LOOPBACK_AUTH_PATH) {
          res.writeHead(404)
          res.end('Not Found')
          return
        }

        const code = url.searchParams.get('code')
        const state = url.searchParams.get('state')
        const error = url.searchParams.get('error')
        const errorDescription = url.searchParams.get('error_description')

        res.writeHead(200, { 'Content-Type': 'text/html' })

        if (error) {
          const message = errorDescription || error
          dispatch({ success: false, error: message })
          res.end(
            `<html><body><h1>Authorization failed</h1><p>${escapeHtml(message)}</p><p>You can close this window and return to Browser Shell.</p></body></html>`,
          )
          return
        }

        if (code && state) {
          dispatch({ success: true, code, state })
          res.end(
            `<html><body><h1>You're logged in</h1><p>You can close this window and return to Browser Shell.</p><script>setTimeout(()=>window.close(), 1000);</script></body></html>`,
          )
          return
        }

        res.end(
          `<html><body><h1>Missing parameters</h1><p>Expected <code>code</code> and <code>state</code> in the callback URL.</p></body></html>`,
        )
      } catch {
        res.writeHead(500)
        res.end('Internal error')
      }
    })

    server.on('error', (err: NodeJS.ErrnoException) => {
      // Most common cause is EADDRINUSE — typically because the
      // inspector desktop app is also running its dev callback server
      // OR a stale browser-shell main process from a previous launch
      // is still bound. Capture diagnostics so the login flow can
      // surface "PID 12345 (Inspector) is holding port 19848" instead
      // of a generic message.
      const holders = err.code === 'EADDRINUSE' ? findPortHolders(LOOPBACK_AUTH_PORT) : []
      lastBindError = { code: err.code, message: err.message, holders }
      console.error(
        `[browser-shell:workos-callback] Server error: ${err.message}`,
        holders.length ? `(holders: ${holders.map((h) => `${h.command}/${h.pid}`).join(', ')})` : '',
      )
      server = null
    })

    server.listen(LOOPBACK_AUTH_PORT, '127.0.0.1', () => {
      lastBindError = null
      console.log(
        `[browser-shell:workos-callback] Listening on http://127.0.0.1:${LOOPBACK_AUTH_PORT}${LOOPBACK_AUTH_PATH}`,
      )
    })
  } finally {
    starting = false
  }
}

export function stopWorkOSCallbackServer(): void {
  if (!server) return
  server.close(() => {
    server = null
  })
}

export function isWorkOSCallbackServerRunning(): boolean {
  return server !== null && server.listening
}
