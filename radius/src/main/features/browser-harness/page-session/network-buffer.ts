import type { CdpResult } from './cdp-utils.ts'
import { valueRecord } from './cdp-utils.ts'

/**
 * RADIUS_BROWSER_NETWORK_BUFFER=1 keeps the data responses of every
 * agent-attached tab (see NetworkBuffer). Off by default: it exists to compare
 * agent runs with and without it on one build
 * (`fleet submit --harness-env RADIUS_BROWSER_NETWORK_BUFFER=1`).
 */
export const RADIUS_BROWSER_NETWORK_BUFFER_ENV = 'RADIUS_BROWSER_NETWORK_BUFFER'

export function browserNetworkBufferEnabled(): boolean {
  return process.env[RADIUS_BROWSER_NETWORK_BUFFER_ENV]?.trim() === '1'
}

// Renderer-side limits passed to Network.enable. Bodies are copied out as soon
// as a response finishes, so the renderer only has to hold one briefly.
export const NETWORK_ENABLE_PARAMS = {
  maxTotalBufferSize: 32 * 1024 * 1024,
  maxResourceBufferSize: 6 * 1024 * 1024,
} as const

const MAX_ENTRIES = 300
const MAX_PENDING_REQUESTS = 2_000
const MAX_ENCODED_BYTES = 6 * 1024 * 1024
const MAX_BODY_CHARS = 1_500_000
const MAX_TOTAL_BODY_CHARS = 12_000_000
const DEFAULT_ROWS = 20
const MAX_ROWS = 100
const ROW_URL_CHARS = 300
const SHAPE_CHARS = 240
const SNIPPET_RADIUS = 90

export type NetworkBodyState =
  /** The response finished and its body is being copied out of the renderer. */
  | 'pending'
  | 'ready'
  /** Not text (base64 from CDP), e.g. protobuf. */
  | 'binary'
  | 'too-large'
  /** Sign-in and token endpoints: the body is never copied. */
  | 'withheld'
  /** Dropped to stay inside the per-tab budget. */
  | 'evicted'
  /** The renderer no longer had it, or the load failed. */
  | 'unavailable'

type NetworkEntry = {
  id: number
  url: string
  method: string
  status: number
  type: string
  contentType: string
  at: number
  iframe: boolean
  bodyState: NetworkBodyState
  body: string | null
  chars: number
  truncated: boolean
  /** A cell result has already named this response. */
  announced: boolean
  /** Outline of the parsed JSON; undefined = not computed, null = not JSON. */
  shape?: string | null
}

type PendingRequest = {
  url: string
  method: string
  type: string
  entry?: NetworkEntry
}

export type NetworkBufferQuery = {
  /** Regular expression source (or plain substring when it does not compile) matched against the URL. */
  urlPattern?: string
  /** Case-insensitive text looked for in the URL and the body. */
  contains?: string
  max?: number
  minChars?: number
  /** Include responses of documents this tab showed before the current one. */
  allPages?: boolean
  /** Include responses loaded by cross-origin iframes. */
  iframes?: boolean
}

export type NetworkBufferRow = {
  id: number
  method: string
  status: number
  type: string
  contentType: string
  chars: number
  ageMs: number
  url: string
  iframe?: true
  previousPage?: true
  truncated?: true
  /** Present when the body cannot be read; says why. */
  body?: Exclude<NetworkBodyState, 'ready'>
  shape?: string
  snippet?: string
}

export type NetworkBufferOptions = {
  fetchBody: (requestId: string, sessionId: string) => Promise<CdpResult>
  now?: () => number
}

const DATA_REQUEST_TYPES = new Set(['xhr', 'fetch'])
const NEVER_DATA_TYPES = new Set(['script', 'stylesheet', 'image', 'media', 'font', 'manifest', 'ping', 'preflight', 'eventsource', 'websocket', 'texttrack'])
const JSON_MIME = /json|graphql/i
const TEXT_DATA_MIME = /^text\/(plain|html|xml|csv)|[/+]xml$/i

/**
 * Data responses are what a page fetches to fill itself in: XHR/fetch replies
 * with a JSON or text body, plus JSON loaded any other way. Scripts, styles,
 * images, media and beacons never qualify.
 */
export function isDataResponse(type: string, mimeType: string): boolean {
  const kind = type.toLowerCase()
  // SVG icons fetched by script have an XML type but are pictures.
  if (NEVER_DATA_TYPES.has(kind) || /^(image|font|audio|video)\//i.test(mimeType)) return false
  if (JSON_MIME.test(mimeType)) return true
  return DATA_REQUEST_TYPES.has(kind) && TEXT_DATA_MIME.test(mimeType)
}

const CREDENTIAL_PATH = /\/(oauth2?|token|login|log-in|signin|sign-in|sign_in|authenticate|authorize|password|passwords|2fa|mfa|otp|sso|saml)(\/|\.|$)/i

/** Sign-in and token endpoints answer with credentials; their bodies are never kept. */
export function isCredentialEndpoint(url: string): boolean {
  try {
    return CREDENTIAL_PATH.test(new URL(url).pathname)
  } catch {
    return false
  }
}

const CREDENTIAL_FIELD = /("(?:access_?token|refresh_?token|id_?token|session_?token|auth_?token|csrf_?token|xsrf_?token|password|passwd|client_?secret|api_?key|secret)"\s*:\s*)"(?:[^"\\]|\\.)*"/gi

/** Best effort: blank the values of well-known credential fields in a JSON text. */
export function redactCredentialFields(text: string): string {
  return text.replace(CREDENTIAL_FIELD, '$1"[redacted]"')
}

const XSSI_PREFIX = /^\s*(?:\)\]\}',?|for\s*\(;;\);|while\s*\(1\);)\s*/

/** Parses a JSON body, tolerating the anti-hijacking prefixes some sites prepend. */
export function parseJsonBody(text: string): unknown {
  return JSON.parse(text.replace(XSSI_PREFIX, ''))
}

/**
 * A one-line outline of a JSON value: keys, array lengths and leaf types. It
 * lets the agent write the extraction without printing the body first.
 */
export function jsonShape(value: unknown, maxChars = SHAPE_CHARS): string {
  const visit = (current: unknown, depth: number): string => {
    if (current === null) return 'null'
    if (Array.isArray(current)) {
      if (current.length === 0) return '[]'
      return `[${current.length}×${depth > 0 ? visit(current[0], depth - 1) : '…'}]`
    }
    if (typeof current === 'object') {
      const keys = Object.keys(current as Record<string, unknown>)
      if (depth <= 0) return `{${keys.length} keys}`
      const shown = keys.slice(0, 12).map((key) => {
        const child = (current as Record<string, unknown>)[key]
        return child !== null && typeof child === 'object' ? `${key}:${visit(child, depth - 1)}` : key
      })
      return `{${shown.join(',')}${keys.length > shown.length ? `,+${keys.length - shown.length}` : ''}}`
    }
    return typeof current
  }
  const shape = visit(value, 5)
  return shape.length > maxChars ? `${shape.slice(0, maxChars - 1)}…` : shape
}

function compileUrlPattern(pattern: string | undefined): ((url: string) => boolean) | null {
  if (!pattern) return null
  try {
    const regex = new RegExp(pattern, 'i')
    return (url) => regex.test(url)
  } catch {
    const needle = pattern.toLowerCase()
    return (url) => url.toLowerCase().includes(needle)
  }
}

/**
 * Per-tab record of the data responses a page loaded while an agent controls
 * the tab, fed by CDP Network events from the tab's own session and its
 * out-of-process iframes. Unlike the in-page fetch/XHR hook behind
 * `tab.network.captureResponses`, it needs no arming: it sees the first data
 * load of a page the agent opens, survives navigations, and the page cannot
 * detect it. CdpTransport stops the events and empties it when the last
 * controller lets go of the tab.
 *
 * Bodies are copied when a response finishes, because the renderer drops them
 * on the next navigation. Request headers, response headers and request
 * bodies are never read.
 */
export class NetworkBuffer {
  private readonly fetchBody: NetworkBufferOptions['fetchBody']
  private readonly now: () => number
  private readonly pending = new Map<string, PendingRequest>()
  private readonly inFlight = new Set<Promise<void>>()
  private entries: NetworkEntry[] = []
  private nextId = 1
  private totalBodyChars = 0
  // Entries with an id below this belong to a document shown earlier.
  private currentPageFirstId = 1

  constructor(options: NetworkBufferOptions) {
    this.fetchBody = options.fetchBody
    this.now = options.now ?? Date.now
  }

  handleEvent(method: string, params: Record<string, unknown>, sessionId = ''): void {
    const requestId = typeof params.requestId === 'string' ? params.requestId : null
    if (!requestId) return
    const key = `${sessionId}:${requestId}`

    if (method === 'Network.requestWillBeSent') {
      // A redirect reuses the request id; the last hop is the one answered.
      const request = valueRecord(params.request)
      this.pending.delete(key)
      this.pending.set(key, {
        url: String(request.url ?? ''),
        method: String(request.method ?? 'GET'),
        type: String(params.type ?? ''),
      })
      if (this.pending.size > MAX_PENDING_REQUESTS) {
        const oldest = this.pending.keys().next().value
        if (oldest !== undefined) this.pending.delete(oldest)
      }
      return
    }

    if (method === 'Network.responseReceived') {
      const request = this.pending.get(key)
      const response = valueRecord(params.response)
      const url = String(response.url || request?.url || '')
      const type = String(params.type || request?.type || 'Other')
      const contentType = String(response.mimeType ?? '')
      if (!/^https?:/i.test(url) || !isDataResponse(type, contentType)) {
        this.pending.delete(key)
        return
      }
      const entry: NetworkEntry = {
        id: this.nextId++,
        url,
        method: request?.method ?? 'GET',
        status: Number(response.status) || 0,
        type,
        contentType,
        at: this.now(),
        iframe: Boolean(sessionId),
        bodyState: 'pending',
        body: null,
        chars: 0,
        truncated: false,
        announced: false,
      }
      this.pending.set(key, { url, method: entry.method, type, entry })
      this.entries.push(entry)
      if (this.entries.length > MAX_ENTRIES) this.forget(this.entries[0])
      return
    }

    if (method === 'Network.loadingFinished') {
      const entry = this.pending.get(key)?.entry
      this.pending.delete(key)
      if (!entry) return
      if (isCredentialEndpoint(entry.url)) {
        entry.bodyState = 'withheld'
        return
      }
      if (Number(params.encodedDataLength) > MAX_ENCODED_BYTES) {
        entry.bodyState = 'too-large'
        return
      }
      const load = this.loadBody(entry, requestId, sessionId)
      this.inFlight.add(load)
      void load.finally(() => this.inFlight.delete(load))
      return
    }

    if (method === 'Network.loadingFailed') {
      const entry = this.pending.get(key)?.entry
      this.pending.delete(key)
      if (entry) this.forget(entry)
    }
  }

  /** The main frame committed a new document: later responses belong to it. */
  markNavigation(): void {
    this.currentPageFirstId = this.nextId
  }

  clear(): void {
    this.pending.clear()
    this.entries = []
    this.totalBodyChars = 0
    this.currentPageFirstId = this.nextId
  }

  /** Waits (bounded) for bodies that are still being copied out. */
  async settle(timeoutMs: number): Promise<void> {
    if (this.inFlight.size === 0 || timeoutMs <= 0) return
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      Promise.allSettled(Array.from(this.inFlight)),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs) }),
    ])
    clearTimeout(timer)
  }

  /** Matching responses, newest first. */
  list(query: NetworkBufferQuery = {}): NetworkBufferRow[] {
    const max = Math.max(1, Math.min(Math.round(Number(query.max) || DEFAULT_ROWS), MAX_ROWS))
    return this.select(query).slice(0, max).map(({ entry, snippet }) => this.row(entry, snippet))
  }

  /** The body of one response: by id, or the newest match of a query. */
  body(target: number | NetworkBufferQuery): { row: NetworkBufferRow; text: string } {
    const entry = typeof target === 'number'
      ? this.entries.find((candidate) => candidate.id === target)
      : this.select(target)[0]?.entry
    if (!entry) {
      throw new Error(typeof target === 'number'
        ? `No buffered response has id ${target}. Ids come from tab.network.recent(); old responses drop out of the buffer.`
        : 'No buffered response matches. tab.network.recent() lists what the page has loaded since this tab came under agent control.')
    }
    if (entry.bodyState !== 'ready' || entry.body === null) {
      throw new Error(`Response ${entry.id} has no readable body (${entry.bodyState}). ${entry.method} ${entry.url.slice(0, ROW_URL_CHARS)}`)
    }
    return { row: this.row(entry), text: entry.body }
  }

  /**
   * The largest JSON responses of the current page that no cell result has
   * mentioned yet, and marks them mentioned. A response still downloading or
   * being copied is left for a later call.
   */
  takeUnannounced(options: { minChars?: number; max?: number } = {}): { count: number; largest: NetworkBufferRow[] } {
    const minChars = options.minChars ?? 2_000
    const fresh = this.entries.filter((entry) => (
      !entry.announced
      && entry.id >= this.currentPageFirstId
      && !entry.iframe
      && entry.bodyState === 'ready'
      && entry.chars >= minChars
      && entry.status >= 200 && entry.status < 300
      && this.shapeOf(entry) !== null
    ))
    for (const entry of fresh) entry.announced = true
    const largest = [...fresh].sort((a, b) => b.chars - a.chars).slice(0, options.max ?? 2)
    return { count: fresh.length, largest: largest.map((entry) => this.row(entry)) }
  }

  private select(query: NetworkBufferQuery): Array<{ entry: NetworkEntry; snippet?: string }> {
    const matchesUrl = compileUrlPattern(query.urlPattern)
    const needle = query.contains ? query.contains.toLowerCase() : ''
    const minChars = Math.max(0, Number(query.minChars) || 0)
    const selected: Array<{ entry: NetworkEntry; snippet?: string }> = []
    for (let index = this.entries.length - 1; index >= 0; index--) {
      const entry = this.entries[index]
      if (!query.allPages && entry.id < this.currentPageFirstId) continue
      if (!query.iframes && entry.iframe) continue
      if (entry.chars < minChars) continue
      if (matchesUrl && !matchesUrl(entry.url)) continue
      if (!needle) {
        selected.push({ entry })
        continue
      }
      const at = entry.body ? entry.body.toLowerCase().indexOf(needle) : -1
      if (at >= 0 && entry.body) {
        const from = Math.max(0, at - SNIPPET_RADIUS)
        const to = Math.min(entry.body.length, at + needle.length + SNIPPET_RADIUS)
        selected.push({ entry, snippet: `${from > 0 ? '…' : ''}${entry.body.slice(from, to)}${to < entry.body.length ? '…' : ''}` })
      } else if (entry.url.toLowerCase().includes(needle)) {
        selected.push({ entry })
      }
    }
    return selected
  }

  private row(entry: NetworkEntry, snippet?: string): NetworkBufferRow {
    const shape = entry.bodyState === 'ready' ? this.shapeOf(entry) : null
    return {
      id: entry.id,
      method: entry.method,
      status: entry.status,
      type: entry.type,
      contentType: entry.contentType,
      chars: entry.chars,
      ageMs: Math.max(0, this.now() - entry.at),
      url: entry.url.length > ROW_URL_CHARS ? `${entry.url.slice(0, ROW_URL_CHARS)}…` : entry.url,
      ...(entry.iframe ? { iframe: true as const } : {}),
      ...(entry.id < this.currentPageFirstId ? { previousPage: true as const } : {}),
      ...(entry.truncated ? { truncated: true as const } : {}),
      ...(entry.bodyState !== 'ready' ? { body: entry.bodyState } : {}),
      ...(shape ? { shape } : {}),
      ...(snippet ? { snippet } : {}),
    }
  }

  private shapeOf(entry: NetworkEntry): string | null {
    if (entry.shape !== undefined) return entry.shape
    entry.shape = null
    // A cut-off body does not parse, and text bodies have no outline.
    if (entry.body !== null && !entry.truncated && (JSON_MIME.test(entry.contentType) || /^\s*[[{]/.test(entry.body.slice(0, 64)))) {
      try {
        entry.shape = jsonShape(parseJsonBody(entry.body))
      } catch {
        entry.shape = null
      }
    }
    return entry.shape
  }

  private async loadBody(entry: NetworkEntry, requestId: string, sessionId: string): Promise<void> {
    let result: CdpResult = {}
    try {
      result = await this.fetchBody(requestId, sessionId)
    } catch {
      result = {}
    }
    // The entry may have been dropped or the buffer cleared while this was out.
    if (!this.entries.includes(entry)) return
    if (typeof result.body !== 'string') {
      entry.bodyState = 'unavailable'
      return
    }
    if (result.base64Encoded === true) {
      entry.bodyState = 'binary'
      return
    }
    if (result.body.length === 0) {
      // Beacons and acknowledgements: nothing to read, so not worth a row.
      this.forget(entry)
      return
    }
    const text = redactCredentialFields(result.body)
    entry.truncated = text.length > MAX_BODY_CHARS
    entry.body = entry.truncated ? text.slice(0, MAX_BODY_CHARS) : text
    entry.chars = text.length
    entry.bodyState = 'ready'
    this.totalBodyChars += entry.body.length
    for (const older of this.entries) {
      if (this.totalBodyChars <= MAX_TOTAL_BODY_CHARS) break
      if (older === entry || older.body === null) continue
      this.totalBodyChars -= older.body.length
      older.body = null
      older.bodyState = 'evicted'
    }
  }

  private forget(entry: NetworkEntry): void {
    const index = this.entries.indexOf(entry)
    if (index < 0) return
    this.entries.splice(index, 1)
    if (entry.body !== null) this.totalBodyChars -= entry.body.length
  }
}
