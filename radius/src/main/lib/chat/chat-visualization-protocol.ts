import { randomUUID } from 'node:crypto'
import { app, session, type Session, type WebContents } from 'electron'
import { CHAT_VISUALIZATION_SCHEME } from '@shared/chat/visualization-contracts'
import * as visualizationModule from '@inspector/chat-core/visualization'
const { VISUALIZATION_CSP } = (Reflect.get(visualizationModule, 'default') ?? visualizationModule) as typeof visualizationModule

const SCHEME = CHAT_VISUALIZATION_SCHEME
// A 1 MB fragment plus 272 KiB of saved state can approach 3.4 MB after
// six-byte JSON escaping and the bundled runtime. Keep the aggregate pool
// bounded independently while allowing every supported snapshot to reopen.
const MAX_DOCUMENT_BYTES = 4_000_000
const MAX_TOTAL_BYTES = 64_000_000
const TTL_MS = 60 * 60 * 1000
const frames = new Map<string, { conversationId: string; document: string; bytes: number; createdAt: number }>()
const registeredSessions = new WeakSet<Session>()
const guardedContents = new WeakSet<WebContents>()

// Scheme privileges are declared in the single registerRadiusWebUiSchemeBeforeReady
// call. Multiple registerSchemesAsPrivileged calls overwrite renderer privileges.

/** CSP blocks subresources, but does not block an iframe navigating itself. */
export function guardVisualizationNavigation(contents: WebContents): void {
  if (guardedContents.has(contents)) return
  guardedContents.add(contents)
  contents.on('will-frame-navigate', event => {
    if (event.frame?.url.startsWith(`${SCHEME}:`) || event.initiator?.url.startsWith(`${SCHEME}:`)) {
      event.preventDefault()
    }
  })
}
app.on('web-contents-created', (_event, contents) => guardVisualizationNavigation(contents))

export function registerVisualizationProtocolForSession(target: Session): void {
  if (registeredSessions.has(target)) return
  target.protocol.handle(SCHEME, request => {
    const url = new URL(request.url)
    const frame = frames.get(url.hostname)
    if (!frame || url.pathname !== '/preview' || request.method !== 'GET' || Date.now() - frame.createdAt > TTL_MS) {
      return new Response('Visualization expired. Reopen the preview.', { status: 404 })
    }
    return new Response(frame.document, { headers: {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': `${VISUALIZATION_CSP}; sandbox allow-scripts; frame-ancestors 'self' radius: browser-shell: chrome-extension: file: http://localhost:* http://127.0.0.1:*`,
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), clipboard-read=(), clipboard-write=()',
    } })
  })
  registeredSessions.add(target)
}

export function prepareVisualizationFrame(conversationId: string, document: string): string {
  if (typeof document !== 'string' || Buffer.byteLength(document) > MAX_DOCUMENT_BYTES) throw new Error('Visualization document is too large.')
  const now = Date.now()
  for (const [token, entry] of frames) if (now - entry.createdAt > TTL_MS) frames.delete(token)
  const bytes = Buffer.byteLength(document)
  if (frames.size >= 128 || [...frames.values()].reduce((sum, frame) => sum + frame.bytes, 0) + bytes > MAX_TOTAL_BYTES) {
    throw new Error('Too many visualization previews are open. Close a preview and retry.')
  }
  registerVisualizationProtocolForSession(session.defaultSession)
  const token = randomUUID()
  frames.set(token, { conversationId, document, bytes, createdAt: now })
  return `${SCHEME}://${token}/preview`
}

export function releaseVisualizationFrame(conversationId: string, rawUrl: string): void {
  let url: URL
  try { url = new URL(rawUrl) } catch { return }
  if (url.protocol === `${SCHEME}:` && frames.get(url.hostname)?.conversationId === conversationId) frames.delete(url.hostname)
}
