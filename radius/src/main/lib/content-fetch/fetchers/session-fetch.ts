// Cookie-aware fetch built on Electron's Session.fetch (which inherits
// the user's tab cookies). Used by the canvas-lms fetcher to call
// Canvas's authenticated `/api/v1/files/.../public_url` endpoint.

import type { Session } from 'electron'

import { networkError, timeoutError } from './errors.ts'

export type SessionFetchResponse = {
  status: number
  headers: Record<string, string>
  body: Buffer
  url: string
}

function mergeSignals(
  signal: AbortSignal | undefined,
  timeoutMs: number | undefined,
): {
  signal?: AbortSignal
  cleanup: () => void
} {
  if (!signal && !timeoutMs) return { cleanup: () => {} }

  const controller = new AbortController()
  let timeout: NodeJS.Timeout | undefined

  const abort = () => {
    if (!controller.signal.aborted) controller.abort()
  }

  if (signal) {
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
  }

  if (timeoutMs && timeoutMs > 0) {
    timeout = setTimeout(abort, timeoutMs)
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      if (timeout) clearTimeout(timeout)
      signal?.removeEventListener('abort', abort)
    },
  }
}

function normalizeHeaders(headers: Headers): Record<string, string> {
  const result: Record<string, string> = {}
  headers.forEach((value, key) => {
    result[key] = value
  })
  return result
}

export async function sessionFetch(
  session: Session,
  url: string,
  init: RequestInit = {},
  opts: { timeoutMs?: number; maxBytes?: number } = {},
): Promise<SessionFetchResponse> {
  const { signal, cleanup } = mergeSignals(init.signal ?? undefined, opts.timeoutMs)
  try {
    const response = await session.fetch(url, {
      ...init,
      signal,
    })
    const bytes = Buffer.from(await response.arrayBuffer())
    const body =
      opts.maxBytes && opts.maxBytes > 0 && bytes.byteLength > opts.maxBytes
        ? bytes.subarray(0, opts.maxBytes)
        : bytes

    return {
      status: response.status,
      headers: normalizeHeaders(response.headers),
      body,
      url: response.url || url,
    }
  } catch (error) {
    if (signal?.aborted) {
      throw timeoutError(`Timed out fetching ${url}`, { cause: error })
    }
    throw networkError(`Failed to fetch ${url}`, { cause: error })
  } finally {
    cleanup()
  }
}
