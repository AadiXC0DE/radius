import type { WebContents } from 'electron'

import { getBrowserPageSession } from '../../page-session/index.ts'
import type { BrowserRunActionTraceRecorder } from '../action-trace.ts'
import { ensureBrowserRunCommandAllowed } from '../security/command-guard.ts'

type BrowserFetchOptions = {
  wc: WebContents
  recordAction?: BrowserRunActionTraceRecorder
}

type SerializedBrowserFetchRequest = {
  url: string
  init: {
    method?: string
    headers?: Array<[string, string]>
    body?: string
    cache?: RequestCache
    credentials?: RequestCredentials
    integrity?: string
    keepalive?: boolean
    mode?: RequestMode
    redirect?: RequestRedirect
    referrer?: string
    referrerPolicy?: ReferrerPolicy
  }
}

type SerializedBrowserFetchResult = {
  ok: boolean
  status?: number
  statusText?: string
  url?: string
  redirected?: boolean
  type?: ResponseType
  headers?: Array<[string, string]>
  body?: string
  error?: string
}

function isRequestLike(value: unknown): value is Request {
  return typeof Request !== 'undefined' && value instanceof Request
}

function headersToEntries(headers: Headers): Array<[string, string]> {
  return Array.from(headers.entries())
}

function maybeAssignInit<T extends keyof RequestInit>(
  target: SerializedBrowserFetchRequest['init'],
  key: T,
  value: RequestInit[T] | undefined,
): void {
  if (value !== undefined && value !== null) {
    Object.assign(target, { [key]: value })
  }
}

async function serializeBody(body: BodyInit | null | undefined): Promise<string | undefined> {
  if (body === undefined || body === null) return undefined
  if (typeof body === 'string') return body
  if (body instanceof URLSearchParams) return body.toString()
  if (typeof Blob !== 'undefined' && body instanceof Blob) return body.text()
  throw new TypeError('browser_run fetch only supports string, URLSearchParams, and Blob request bodies.')
}

/**
 * Resolves relative URLs (e.g. `/api/search`) against the active tab origin so
 * `fetch('/api/...')` works the way it would inside the page. Absolute URLs are
 * returned unchanged.
 */
export function resolveBrowserFetchUrl(url: string, baseUrl?: string): string {
  try {
    return new URL(url).toString()
  } catch {
    if (baseUrl) {
      try {
        return new URL(url, baseUrl).toString()
      } catch {
        // Fall through and let the page-context fetch surface the error.
      }
    }
    return url
  }
}

async function normalizeBrowserFetchRequest(
  input: RequestInfo | URL,
  init?: RequestInit,
  baseUrl?: string,
): Promise<SerializedBrowserFetchRequest> {
  const headers = new Headers()
  let url = input instanceof URL ? input.toString() : String(input)
  const requestInit: SerializedBrowserFetchRequest['init'] = {}

  if (isRequestLike(input)) {
    url = input.url
    input.headers.forEach((value, key) => headers.set(key, value))
    maybeAssignInit(requestInit, 'method', input.method)
    maybeAssignInit(requestInit, 'cache', input.cache)
    maybeAssignInit(requestInit, 'credentials', input.credentials)
    maybeAssignInit(requestInit, 'integrity', input.integrity)
    maybeAssignInit(requestInit, 'keepalive', input.keepalive)
    maybeAssignInit(requestInit, 'mode', input.mode)
    maybeAssignInit(requestInit, 'redirect', input.redirect)
    maybeAssignInit(requestInit, 'referrer', input.referrer)
    maybeAssignInit(requestInit, 'referrerPolicy', input.referrerPolicy)
    const requestBody = await serializeBody(['GET', 'HEAD'].includes(input.method.toUpperCase()) ? undefined : await input.clone().blob())
    if (requestBody !== undefined) requestInit.body = requestBody
  }

  if (init?.headers) {
    new Headers(init.headers).forEach((value, key) => headers.set(key, value))
  }
  maybeAssignInit(requestInit, 'method', init?.method)
  maybeAssignInit(requestInit, 'cache', init?.cache)
  maybeAssignInit(requestInit, 'credentials', init?.credentials)
  maybeAssignInit(requestInit, 'integrity', init?.integrity)
  maybeAssignInit(requestInit, 'keepalive', init?.keepalive)
  maybeAssignInit(requestInit, 'mode', init?.mode)
  maybeAssignInit(requestInit, 'redirect', init?.redirect)
  maybeAssignInit(requestInit, 'referrer', init?.referrer)
  maybeAssignInit(requestInit, 'referrerPolicy', init?.referrerPolicy)

  const initBody = await serializeBody(init?.body)
  if (initBody !== undefined) requestInit.body = initBody
  if (init?.body instanceof URLSearchParams && !headers.has('content-type')) {
    headers.set('content-type', 'application/x-www-form-urlencoded;charset=UTF-8')
  }
  const headerEntries = headersToEntries(headers)
  if (headerEntries.length > 0) requestInit.headers = headerEntries

  return { url: resolveBrowserFetchUrl(url, baseUrl), init: requestInit }
}

function defineResponseValue(response: Response, key: string, value: unknown): void {
  try {
    Object.defineProperty(response, key, {
      configurable: true,
      enumerable: true,
      value,
    })
  } catch {
    // Best effort parity with browser Response fields that are read-only in Node.
  }
}

function responseFromSerialized(result: SerializedBrowserFetchResult): Response {
  const status = typeof result.status === 'number' ? result.status : 200
  const responseInit: ResponseInit = {
    headers: result.headers,
    status: status >= 200 && status <= 599 ? status : 200,
    statusText: result.statusText,
  }
  const body = [204, 205, 304].includes(responseInit.status ?? 200) ? null : result.body ?? ''
  const response = new Response(body, responseInit)
  defineResponseValue(response, 'url', result.url ?? '')
  defineResponseValue(response, 'redirected', Boolean(result.redirected))
  defineResponseValue(response, 'type', result.type ?? 'basic')
  return response
}

export function createBrowserRunPageFetch(options: BrowserFetchOptions): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = await normalizeBrowserFetchRequest(input, init, options.wc.getURL())
    await ensureBrowserRunCommandAllowed({ kind: 'targetUrl', action: 'fetch', url: request.url })
    const result = await getBrowserPageSession(options.wc).evaluatePageFunction(async (serializedRequest: SerializedBrowserFetchRequest): Promise<SerializedBrowserFetchResult> => {
      try {
        const response = await window.fetch(serializedRequest.url, serializedRequest.init)
        return {
          ok: true,
          status: response.status,
          statusText: response.statusText,
          url: response.url,
          redirected: response.redirected,
          type: response.type,
          headers: Array.from(response.headers.entries()),
          body: await response.text(),
        }
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        }
      }
    }, [request], { world: 'main', readonly: false }) as SerializedBrowserFetchResult

    await options.recordAction?.({
      action: 'FETCH',
      source: 'fetch',
      ok: result.ok,
      target: request.url,
    })

    if (!result.ok) {
      throw new TypeError(`browser_run fetch failed in page context: ${result.error ?? 'unknown error'}`)
    }
    return responseFromSerialized(result)
  }) as typeof fetch
}
