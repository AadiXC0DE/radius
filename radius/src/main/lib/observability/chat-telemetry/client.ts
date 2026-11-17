import { CHAT_TURN_TELEMETRY_PATH } from '@inspector/contracts'

import type { ChatTelemetrySettings } from './config'

/**
 * Posts a finished chat turn to the Radius backend. Requests go through
 * Electron's `net.fetch`, so they follow the system proxy and OS trust store
 * like the rest of the browser does.
 */

export type ChatTelemetryFetch = (url: string, init: RequestInit) => Promise<Response>

/** How the backend tells one sender from another. */
export type ChatTelemetrySender = {
  installId: string
  /** Absent when signed out: the backend then stores the turn under the install id. */
  accessToken?: string
  /**
   * The account the token belongs to. A turn is only reported under an account
   * when the same account was signed in when the turn started.
   */
  userId?: string
}

/**
 * The account an access token names: its `sub` claim, which is what the
 * backend attributes a turn to. Read without verifying the token, because it
 * is only used to compare two tokens this app was itself issued.
 */
export function accessTokenUserId(accessToken: string): string | undefined {
  const payload = accessToken.split('.')[1]
  if (!payload) return undefined
  try {
    const claims: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    const subject = typeof claims === 'object' && claims !== null ? (claims as { sub?: unknown }).sub : undefined
    return typeof subject === 'string' && subject ? subject : undefined
  } catch {
    return undefined
  }
}

export type SendChatTurnTelemetryOptions = {
  settings: ChatTelemetrySettings
  /** The serialized `ChatTurnTelemetryPayload`. */
  body: string
  sender: ChatTelemetrySender
  fetch?: ChatTelemetryFetch
  /** Waits between attempts; replaced in tests so retries do not sleep. */
  delay?: (ms: number) => Promise<void>
}

const MAX_ATTEMPTS = 3
const REQUEST_TIMEOUT_MS = 15_000
const RETRY_BASE_DELAY_MS = 1_000

async function electronNetFetch(url: string, init: RequestInit): Promise<Response> {
  const { net } = await import('electron')
  return await net.fetch(url, init)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// 429 is the backend's rate limit: sending the turn again would only add to it.
function isRetryableStatus(status: number): boolean {
  return status === 408 || status >= 500
}

/**
 * Sends the turn, retrying network errors, timeouts and 5xx responses. The
 * backend derives its record ids from the sender and the turn id, so a retry
 * rewrites the same record instead of adding a duplicate. Rejects when the
 * turn is refused or still fails after the last attempt.
 */
export async function sendChatTurnTelemetry(options: SendChatTurnTelemetryOptions): Promise<void> {
  const { settings, body, sender } = options
  const url = new URL(CHAT_TURN_TELEMETRY_PATH, `${settings.backendBaseUrl}/`).toString()
  const fetch = options.fetch ?? electronNetFetch
  const delay = options.delay ?? sleep
  if (settings.debug) console.log('[chat-telemetry] POST', url, body)

  let lastError: unknown
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    let retryable = true
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Install-Id': sender.installId,
          ...(sender.accessToken ? { Authorization: `Bearer ${sender.accessToken}` } : {}),
        },
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      if (response.ok) return
      retryable = isRetryableStatus(response.status)
      lastError = new Error(`Radius backend responded ${response.status}`)
    } catch (error) {
      lastError = error
    }
    if (!retryable || attempt === MAX_ATTEMPTS) break
    await delay(RETRY_BASE_DELAY_MS * 2 ** (attempt - 1))
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}
