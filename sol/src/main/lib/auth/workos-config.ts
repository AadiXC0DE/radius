import { randomBytes } from 'node:crypto'

// WorkOS AuthKit config for browser-shell. Mirrors the Inspector desktop
// app's setup (`inspector/app/lib/workos/config.ts`) so we can reuse the
// same backend exchange endpoint and the same WorkOS allow-listed
// redirect URIs. The desktop app currently allow-lists three redirect
// URIs: `inspector://auth/callback` (production deep link),
// `https://solbrowser.com/auth/callback` (production web bounce),
// and `http://127.0.0.1:19848/auth/callback` (loopback for dev). The
// loopback is the only one that works in browser-shell without
// shipping a second deep-link scheme registration, so we use it for
// both packaged and dev runs of browser-shell.
//
// Note: port 19848 is shared with the inspector desktop app's dev mode.
// If both run at once one will fail to bind; that's acceptable for now
// since users rarely run both simultaneously.

// Default client id belongs to the dedicated Sol Browser WorkOS
// application. Prefer the Sol-specific env var so shared dev env files can
// still carry the legacy TryInspector `WORKOS_CLIENT_ID`.
const DEFAULT_CLIENT_ID = 'client_01EXAMPLEWORKOSCLIENTID00'
const DEFAULT_BACKEND_BASE_URL = 'https://solbrowser.com'
const DEFAULT_AUTH_API_BASE_URL = 'https://api.solbrowser.com'

export const LOOPBACK_AUTH_PORT = 19848
export const LOOPBACK_AUTH_PATH = '/auth/callback'
export const LOOPBACK_REDIRECT_URI = `http://127.0.0.1:${LOOPBACK_AUTH_PORT}${LOOPBACK_AUTH_PATH}`

// Custom-scheme redirect used by the macOS ASWebAuthenticationSession path.
// The session intercepts a redirect to this scheme itself — no loopback HTTP
// server and no OS-level URL-handler registration is required (unlike a real
// deep link). WorkOS must allow-list `sol://auth/callback` for this to work.
export const SOL_AUTH_SCHEME = 'sol'
export const SOL_AUTH_REDIRECT_URI = `${SOL_AUTH_SCHEME}://auth/callback`

// Cap blocking auth roundtrips so a slow/unresponsive backend (e.g. a
// dev Next.js server still compiling the route, or an upstream outage)
// surfaces a typed error to the UI instead of leaving the connect
// button stuck on "Connecting…" forever.
const AUTH_HTTP_TIMEOUT_MS = 30_000

export interface WorkOSConfig {
  clientId: string
  redirectUri: string
  backendBaseUrl: string
  authApiBaseUrl: string
}

export function getWorkOSConfig(): WorkOSConfig {
  const clientId = (
    process.env.SOL_WORKOS_CLIENT_ID?.trim() ||
    process.env.WORKOS_CLIENT_ID?.trim() ||
    DEFAULT_CLIENT_ID
  ).trim()
  const backendBaseUrl = (
    process.env.INSPECTOR_API_BASE_URL?.trim() || DEFAULT_BACKEND_BASE_URL
  ).replace(/\/$/, '')
  const authApiBaseUrl = (
    process.env.WORKOS_AUTH_API_BASE_URL?.trim() || DEFAULT_AUTH_API_BASE_URL
  ).replace(/\/$/, '')
  return {
    clientId,
    redirectUri: LOOPBACK_REDIRECT_URI,
    backendBaseUrl,
    authApiBaseUrl,
  }
}

/**
 * Generate the URL to open in the user's browser to start the AuthKit
 * authorization flow. State is required for CSRF — the caller stores it
 * before opening the URL and matches it when the callback arrives.
 */
export function getWorkOSAuthorizationUrl(
  state: string,
  options?: {
    screenHint?: 'sign-up' | 'sign-in'
    loginHint?: string
    provider?: 'authkit' | 'GoogleOAuth' | 'GitHubOAuth'
    // Override the redirect URI baked into the authorize request. Defaults to
    // the loopback URI; the web-auth path passes SOL_AUTH_REDIRECT_URI.
    redirectUri?: string
  },
): string {
  const config = getWorkOSConfig()
  const provider = options?.provider ?? 'authkit'
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: options?.redirectUri ?? config.redirectUri,
    response_type: 'code',
    provider,
    state,
  })
  if (provider === 'authkit' && options?.screenHint) {
    params.set('screen_hint', options.screenHint)
  }
  if (options?.loginHint) {
    params.set('login_hint', options.loginHint)
  }
  return `${config.authApiBaseUrl}/user_management/authorize?${params.toString()}`
}

export interface ExchangedTokens {
  accessToken: string
  refreshToken: string
  user: {
    id: string
    email: string
    firstName?: string
    lastName?: string
    emailVerified: boolean
    profilePictureUrl?: string
  }
  sessionId?: string
  expiresIn: number
}

export interface EmailVerificationRequiredResult {
  needsEmailVerification: true
  pendingAuthenticationToken: string
  email?: string
}

export type PasswordAuthResponse = ExchangedTokens | EmailVerificationRequiredResult

export interface WorkOSPasswordCredentials {
  email: string
  password: string
}

export interface WorkOSEmailVerificationCredentials {
  pendingAuthenticationToken: string
  code: string
}

/**
 * Exchange the authorization code for access + refresh tokens via the
 * inspector website's backend proxy. The proxy holds the WorkOS API
 * key — the desktop client never sees it — so this is just a fetch.
 */
export async function exchangeCodeForTokens(code: string): Promise<ExchangedTokens> {
  const { backendBaseUrl, clientId } = getWorkOSConfig()
  let response: Response
  try {
    response = await fetch(`${backendBaseUrl}/api/auth/workos/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, clientId }),
      signal: AbortSignal.timeout(AUTH_HTTP_TIMEOUT_MS),
    })
  } catch (error) {
    if ((error as { name?: string })?.name === 'TimeoutError') {
      throw new Error(
        `WorkOS token exchange timed out after ${AUTH_HTTP_TIMEOUT_MS / 1000}s. ` +
        `The backend at ${backendBaseUrl} did not respond. Check that it is reachable and try again.`,
      )
    }
    throw error
  }
  if (!response.ok) {
    const errorBody = await response.text().catch(() => '')
    let detail = errorBody
    try {
      const parsed = JSON.parse(errorBody)
      if (parsed.error) detail = parsed.error
    } catch { /* use raw body */ }
    throw new Error(`WorkOS token exchange failed (${response.status}): ${detail}`)
  }
  const result = (await response.json()) as ExchangedTokens
  return result
}

export async function exchangePasswordForTokens(
  credentials: WorkOSPasswordCredentials,
): Promise<PasswordAuthResponse> {
  const { backendBaseUrl, clientId } = getWorkOSConfig()
  let response: Response
  try {
    response = await fetch(`${backendBaseUrl}/api/auth/workos/password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId,
        email: credentials.email,
        password: credentials.password,
      }),
      signal: AbortSignal.timeout(AUTH_HTTP_TIMEOUT_MS),
    })
  } catch (error) {
    if ((error as { name?: string })?.name === 'TimeoutError') {
      throw new Error(
        `WorkOS password login timed out after ${AUTH_HTTP_TIMEOUT_MS / 1000}s. ` +
        `The backend at ${backendBaseUrl} did not respond. Check that it is reachable and try again.`,
      )
    }
    throw error
  }

  if (!response.ok) {
    const errorBody = await response.text().catch(() => '')
    let detail = errorBody
    try {
      const parsed = JSON.parse(errorBody) as { error?: string }
      if (parsed.error) detail = parsed.error
    } catch { /* use raw body */ }
    throw new Error(`WorkOS password login failed (${response.status}): ${detail}`)
  }

  return (await response.json()) as PasswordAuthResponse
}

export async function signUpPasswordForTokens(
  credentials: WorkOSPasswordCredentials,
): Promise<PasswordAuthResponse> {
  const { backendBaseUrl, clientId } = getWorkOSConfig()
  let response: Response
  try {
    response = await fetch(`${backendBaseUrl}/api/auth/workos/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId,
        email: credentials.email,
        password: credentials.password,
      }),
      signal: AbortSignal.timeout(AUTH_HTTP_TIMEOUT_MS),
    })
  } catch (error) {
    if ((error as { name?: string })?.name === 'TimeoutError') {
      throw new Error(
        `WorkOS sign up timed out after ${AUTH_HTTP_TIMEOUT_MS / 1000}s. ` +
        `The backend at ${backendBaseUrl} did not respond. Check that it is reachable and try again.`,
      )
    }
    throw error
  }

  if (!response.ok) {
    const errorBody = await response.text().catch(() => '')
    let detail = errorBody
    try {
      const parsed = JSON.parse(errorBody) as { error?: string }
      if (parsed.error) detail = parsed.error
    } catch { /* use raw body */ }
    throw new Error(`WorkOS sign up failed (${response.status}): ${detail}`)
  }

  return (await response.json()) as PasswordAuthResponse
}

export async function verifyEmailForTokens(
  credentials: WorkOSEmailVerificationCredentials,
): Promise<ExchangedTokens> {
  const { backendBaseUrl, clientId } = getWorkOSConfig()
  let response: Response
  try {
    response = await fetch(`${backendBaseUrl}/api/auth/workos/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId,
        pendingAuthenticationToken: credentials.pendingAuthenticationToken,
        code: credentials.code,
      }),
      signal: AbortSignal.timeout(AUTH_HTTP_TIMEOUT_MS),
    })
  } catch (error) {
    if ((error as { name?: string })?.name === 'TimeoutError') {
      throw new Error(
        `WorkOS email verification timed out after ${AUTH_HTTP_TIMEOUT_MS / 1000}s. ` +
        `The backend at ${backendBaseUrl} did not respond. Check that it is reachable and try again.`,
      )
    }
    throw error
  }

  if (!response.ok) {
    const errorBody = await response.text().catch(() => '')
    let detail = errorBody
    try {
      const parsed = JSON.parse(errorBody) as { error?: string }
      if (parsed.error) detail = parsed.error
    } catch { /* use raw body */ }
    throw new Error(`WorkOS email verification failed (${response.status}): ${detail}`)
  }

  return (await response.json()) as ExchangedTokens
}

export interface RefreshedTokens {
  accessToken: string
  refreshToken: string
  expiresIn: number
}

/**
 * Typed refresh error so callers can branch on intent rather than substring-
 * matching error messages. `invalid_grant` means the refresh token is
 * permanently dead (revoked, expired, or rotated by another caller) and the
 * stored tokens should be cleared. `transient` means the refresh attempt
 * itself failed (5xx, timeout, network) and the stored tokens should be left
 * alone so the next attempt can succeed.
 */
export class WorkOSRefreshError extends Error {
  readonly kind: 'invalid_grant' | 'transient'
  readonly status?: number

  constructor(
    kind: 'invalid_grant' | 'transient',
    message: string,
    status?: number,
  ) {
    super(message)
    this.name = 'WorkOSRefreshError'
    this.kind = kind
    this.status = status
  }
}

/**
 * Refresh access + refresh tokens via the same backend proxy. Throws
 * `WorkOSRefreshError` on every failure path so callers can branch on
 * `error.kind` without parsing the message text.
 */
export async function refreshAccessToken(refreshToken: string): Promise<RefreshedTokens> {
  const { backendBaseUrl, clientId } = getWorkOSConfig()
  let response: Response
  try {
    response = await fetch(`${backendBaseUrl}/api/auth/workos/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken, clientId }),
      signal: AbortSignal.timeout(AUTH_HTTP_TIMEOUT_MS),
    })
  } catch (error) {
    if ((error as { name?: string })?.name === 'TimeoutError') {
      throw new WorkOSRefreshError(
        'transient',
        `WorkOS token refresh timed out after ${AUTH_HTTP_TIMEOUT_MS / 1000}s ` +
        `(backend at ${backendBaseUrl} unresponsive)`,
      )
    }
    throw new WorkOSRefreshError(
      'transient',
      `WorkOS token refresh network error: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  if (!response.ok) {
    const errorBody = await response.text().catch(() => '')
    let parsedCode: string | undefined
    try {
      const parsed = JSON.parse(errorBody) as { code?: unknown }
      if (typeof parsed?.code === 'string') parsedCode = parsed.code
    } catch {
      // Body wasn't JSON — fall through to status-based classification.
    }
    if (response.status === 401 || parsedCode === 'invalid_grant') {
      throw new WorkOSRefreshError(
        'invalid_grant',
        'Refresh token is expired or revoked',
        response.status,
      )
    }
    throw new WorkOSRefreshError(
      'transient',
      `WorkOS token refresh failed: ${response.status} ${errorBody}`,
      response.status,
    )
  }
  return (await response.json()) as RefreshedTokens
}

/** URL-safe random string for the OAuth `state` parameter. */
export function generateOAuthState(byteLength = 32): string {
  return randomBytes(byteLength).toString('base64url')
}
