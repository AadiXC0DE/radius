import * as http from 'node:http'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'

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
const WORKOS_CALLBACK_LOGO_ASSET_PATH = path.join('auth', 'secondary-logo.svg')
const WORKOS_CALLBACK_DM_SANS_FONT_ASSET_PATH = path.join('auth', 'fonts', 'dm-sans-400.ttf')
const WORKOS_CALLBACK_DM_MONO_FONT_ASSET_PATH = path.join(
  'packages',
  'brand',
  'src',
  'fonts',
  'dm-mono',
  'dm-mono-400.ttf',
)
const assetDataUriCache = new Map<string, string | null>()
let callbackLogoSvgCache: string | null | undefined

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

function authAssetPathCandidates(relativePath: string): string[] {
  const electronProcess = process as typeof process & { resourcesPath?: string }
  return [
    relativePath === WORKOS_CALLBACK_LOGO_ASSET_PATH
      ? path.join(process.cwd(), 'website', 'public', 'brand', 'sol', 'secondary-logo.svg')
      : undefined,
    electronProcess.resourcesPath ? path.join(electronProcess.resourcesPath, 'assets', relativePath) : undefined,
    path.join(process.cwd(), 'assets', relativePath),
    path.join(process.cwd(), 'sol', 'assets', relativePath),
    path.join(process.cwd(), relativePath),
  ].filter((candidate): candidate is string => Boolean(candidate))
}

function readCallbackLogoSvg(): string {
  if (callbackLogoSvgCache !== undefined) return callbackLogoSvgCache ?? ''

  for (const candidate of authAssetPathCandidates(WORKOS_CALLBACK_LOGO_ASSET_PATH)) {
    try {
      const svg = readFileSync(candidate, 'utf8')
      callbackLogoSvgCache = svg
        .replace('<svg ', '<svg class="sol-callback-logo__svg" aria-hidden="true" focusable="false" ')
        .replaceAll('fill="white"', 'fill="currentColor"')
      return callbackLogoSvgCache
    } catch {
      // Try the next runtime asset location.
    }
  }

  callbackLogoSvgCache = null
  return ''
}

function readCallbackAssetDataUri(relativePath: string, mimeType: string): string {
  const cacheKey = `${mimeType}:${relativePath}`
  if (assetDataUriCache.has(cacheKey)) {
    return assetDataUriCache.get(cacheKey) ?? ''
  }

  for (const candidate of authAssetPathCandidates(relativePath)) {
    try {
      const dataUri = `data:${mimeType};base64,${readFileSync(candidate).toString('base64')}`
      assetDataUriCache.set(cacheKey, dataUri)
      return dataUri
    } catch {
      // Try the next runtime asset location.
    }
  }

  assetDataUriCache.set(cacheKey, null)
  return ''
}

function callbackFontFaceCss(): string {
  const dmSans = readCallbackAssetDataUri(WORKOS_CALLBACK_DM_SANS_FONT_ASSET_PATH, 'font/ttf')
  const dmMono = readCallbackAssetDataUri(WORKOS_CALLBACK_DM_MONO_FONT_ASSET_PATH, 'font/ttf')
  const rules: string[] = []

  if (dmSans) {
    rules.push(`@font-face {
  font-family: "DM Sans";
  font-style: normal;
  font-weight: 400;
  src: url("${dmSans}") format("truetype");
}`)
  }

  if (dmMono) {
    rules.push(`@font-face {
  font-family: "DM Mono";
  font-style: normal;
  font-weight: 400;
  src: url("${dmMono}") format("truetype");
}`)
  }

  return rules.join('\n\n')
}

function callbackPageHtml(options: {
  autoClose?: boolean
  body: string
  heading: string
  title: string
}): string {
  const logoSvg = readCallbackLogoSvg()
  const logo = logoSvg ? `<div class="sol-callback-logo" aria-hidden="true">${logoSvg}</div>` : ''
  const title = escapeHtml(options.title)
  const heading = escapeHtml(options.heading)
  const body = escapeHtml(options.body)

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${title}</title>
<style>
${callbackFontFaceCss()}

* {
  box-sizing: border-box;
}

html,
body {
  margin: 0;
  min-height: 100%;
}

body {
  background: #fff;
  color: #11110f;
  font-family: "DM Sans", "Avenir Next", "Helvetica Neue", Arial, ui-sans-serif, system-ui, sans-serif;
}

.sol-callback-page {
  display: grid;
  min-height: 100vh;
  min-height: 100svh;
  place-items: center;
  padding: 32px;
}

.sol-callback-content {
  display: grid;
  justify-items: center;
  gap: 16px;
  max-width: 520px;
  text-align: center;
}

.sol-callback-logo {
  display: block;
  width: clamp(5.75rem, 12vw, 8rem);
  color: #11110f;
}

.sol-callback-logo__svg {
  display: block;
  height: auto;
  width: 100%;
}

.sol-callback-heading {
  margin: 6px 0 0;
  color: #11110f;
  font-family: "DM Sans", "Avenir Next", "Helvetica Neue", Arial, ui-sans-serif, system-ui, sans-serif;
  font-size: clamp(2.75rem, 6vw, 5.25rem);
  font-weight: 400;
  letter-spacing: 0;
  line-height: 0.96;
}

.sol-callback-body {
  margin: 0;
  color: rgb(17 17 15 / 0.68);
  font-family: "DM Mono", "SFMono-Regular", Consolas, "Liberation Mono", ui-monospace, monospace;
  font-size: clamp(0.875rem, 1.45vw, 1rem);
  font-weight: 400;
  letter-spacing: 0;
  line-height: 1.5;
}
</style>
</head>
<body>
<main class="sol-callback-page" aria-labelledby="sol-callback-heading">
  <section class="sol-callback-content">
    ${logo}
    <h1 class="sol-callback-heading" id="sol-callback-heading">${heading}</h1>
    <p class="sol-callback-body">${body}</p>
  </section>
</main>
${options.autoClose ? '<script>setTimeout(() => window.close(), 1000)</script>' : ''}
</body>
</html>`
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
            callbackPageHtml({
              body: message,
              heading: 'Sign in failed',
              title: 'Sign in failed',
            }),
          )
          return
        }

        if (code && state) {
          dispatch({ success: true, code, state })
          res.end(
            callbackPageHtml({
              autoClose: true,
              body: 'Return to Sol to continue.',
              heading: "You're logged in",
              title: "You're logged in",
            }),
          )
          return
        }

        res.end(
          callbackPageHtml({
            body: 'Return to Sol and try signing in again.',
            heading: 'Missing details',
            title: 'Missing details',
          }),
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
    // Don't let the loopback listener hold the process open during shutdown; the
    // login flow that started it will stopWorkOSCallbackServer() when it's done.
    server.unref()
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
