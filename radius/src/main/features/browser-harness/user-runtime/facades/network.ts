import type { WebContents } from 'electron'

import {
  browserNetworkBufferEnabled,
  getBrowserPageSession,
  parseJsonBody,
  type NetworkBuffer,
  type NetworkBufferQuery,
} from '../../page-session/index.ts'
import type { BrowserRunActionTraceRecorder } from '../action-trace.ts'
import {
  collectNetworkCapture,
  disableAndClearNetworkCapture,
  installAndConfigureNetworkCapture,
} from './network-page-hook.ts'
import { isRegExpLike } from '../locators/descriptors.ts'

export type NetworkFacadeOptions = {
  wc: WebContents
  recordAction?: BrowserRunActionTraceRecorder
}

const MAX_TIMEOUT_MS = 30_000
const DEFAULT_TIMEOUT_MS = 4_000
const MAX_ENTRIES = 200

const INSTALL_AND_CONFIGURE_SOURCE = `(${installAndConfigureNetworkCapture.toString()})`
const COLLECT_SOURCE = `(${collectNetworkCapture.toString()})`
const DISABLE_AND_CLEAR_SOURCE = `(${disableAndClearNetworkCapture.toString()})`

function normalizePatterns(urlPattern: unknown): string[] {
  if (urlPattern == null) return []
  const list = Array.isArray(urlPattern) ? urlPattern : [urlPattern]
  return list
    .map((value) => (isRegExpLike(value) ? value.source : String(value)))
    .filter((value) => value.length > 0)
}

const BUFFER_SETTLE_MS = 1_000
const DEFAULT_TEXT_CHARS = 20_000

/** `'price'` looks in URLs and bodies, a RegExp matches URLs, an object is a full query. */
function normalizeBufferQuery(input: unknown): NetworkBufferQuery {
  if (typeof input === 'string') return { contains: input }
  if (isRegExpLike(input)) return { urlPattern: input.source }
  if (!input || typeof input !== 'object') return {}
  const record = input as Record<string, unknown>
  const urlPattern = record.urlPattern
  return {
    ...(urlPattern != null ? { urlPattern: isRegExpLike(urlPattern) ? urlPattern.source : String(urlPattern) } : {}),
    ...(typeof record.contains === 'string' && record.contains ? { contains: record.contains } : {}),
    ...(typeof record.max === 'number' ? { max: record.max } : {}),
    ...(typeof record.minChars === 'number' ? { minChars: record.minChars } : {}),
    ...(record.allPages === true ? { allPages: true } : {}),
    ...(record.iframes === true ? { iframes: true } : {}),
  }
}

function clampNetworkTimeout(value: unknown): number {
  const candidate = typeof value === 'number' && Number.isFinite(value) ? value : DEFAULT_TIMEOUT_MS
  return Math.max(0, Math.min(candidate, MAX_TIMEOUT_MS))
}

/**
 * `tab.network` — a small response-capture surface that replaces the missing
 * Playwright `page.on('response')` / `route` event APIs (whose listener
 * lifecycle does not fit the cell model). Use `startCapture` then act, then
 * `collect`, or `captureResponses` for a one-shot timed window.
 *
 * With the network buffer on, `recent` / `json` / `text` read what the page
 * already loaded instead: no arming, and the first data load is included.
 */
export function createNetworkFacade(options: NetworkFacadeOptions): Record<string, unknown> {
  const { wc } = options

  const startCapture = async (input: { urlPattern?: unknown; max?: number } = {}) => {
    const patterns = normalizePatterns(input.urlPattern)
    const max = typeof input.max === 'number' && Number.isFinite(input.max)
      ? Math.max(1, Math.min(Math.round(input.max), MAX_ENTRIES))
      : MAX_ENTRIES
    const result = await getBrowserPageSession(wc).evaluatePageFunction(
      `${INSTALL_AND_CONFIGURE_SOURCE}(${JSON.stringify(patterns)}, ${max})`,
      [],
      { world: 'main', readonly: false },
    )
    await options.recordAction?.({ action: 'QUERY', source: 'tab.network.startCapture', ok: true, target: patterns.join(', ') || '(all)' })
    return result
  }

  const collect = async (input: { clear?: boolean } = {}) => {
    const result = await getBrowserPageSession(wc).evaluatePageFunction(
      `${COLLECT_SOURCE}(${input.clear === false ? 'false' : 'true'})`,
      [],
      { world: 'main', readonly: false },
    )
    return Array.isArray(result) ? result : []
  }

  const stop = async () => {
    return getBrowserPageSession(wc).evaluatePageFunction(`${DISABLE_AND_CLEAR_SOURCE}()`, [], { world: 'main', readonly: false })
  }

  const captureResponses = async (input: { urlPattern?: unknown; timeoutMs?: number; max?: number } = {}) => {
    await startCapture(input)
    await new Promise((resolve) => setTimeout(resolve, clampNetworkTimeout(input.timeoutMs)))
    const entries = await collect({ clear: true })
    await stop()
    return entries
  }

  if (!browserNetworkBufferEnabled()) return { startCapture, collect, stop, captureResponses }

  // The always-on buffer (RADIUS_BROWSER_NETWORK_BUFFER=1): what the page has
  // loaded since this tab came under agent control, with no capture to arm.
  const buffer = async (): Promise<NetworkBuffer> => {
    const session = getBrowserPageSession(wc)
    const current = session.networkBuffer
    if (!current) throw new Error('The network buffer is not available on this tab.')
    await session.attach()
    await current.settle(BUFFER_SETTLE_MS)
    return current
  }
  const bodyOf = async (target: unknown, source: string) => {
    const found = (await buffer()).body(typeof target === 'number' ? target : normalizeBufferQuery(target))
    await options.recordAction?.({ action: 'QUERY', source, ok: true, target: `${found.row.id} ${found.row.url}`.slice(0, 200) })
    return found
  }

  const recent = async (input: unknown = {}) => {
    const query = normalizeBufferQuery(input)
    const rows = (await buffer()).list(query)
    await options.recordAction?.({ action: 'QUERY', source: 'tab.network.recent', ok: true, target: query.contains ?? query.urlPattern ?? '(all)' })
    return rows
  }

  const json = async (target: unknown) => {
    const { row, text } = await bodyOf(target, 'tab.network.json')
    if (row.truncated) {
      throw new Error(`Response ${row.id} is ${row.chars} chars and was cut off in the buffer, so it does not parse. Request it again with fetch(${JSON.stringify(row.url)}).`)
    }
    try {
      return parseJsonBody(text)
    } catch {
      throw new Error(`Response ${row.id} (${row.contentType || 'no content type'}) is not JSON. Read it with tab.network.text(${row.id}).`)
    }
  }

  const text = async (target: unknown, input: { maxChars?: number } = {}) => {
    const { text: body } = await bodyOf(target, 'tab.network.text')
    const maxChars = typeof input.maxChars === 'number' && Number.isFinite(input.maxChars)
      ? Math.max(1, Math.round(input.maxChars))
      : DEFAULT_TEXT_CHARS
    return body.length > maxChars ? `${body.slice(0, maxChars)}… [${body.length - maxChars} more chars; pass { maxChars }]` : body
  }

  return { startCapture, collect, stop, captureResponses, recent, json, text }
}
