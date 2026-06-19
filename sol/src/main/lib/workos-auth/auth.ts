import { randomBytes } from 'node:crypto'

import { safeStorage } from 'electron'
import { createWorkOS } from '@workos-inc/node'
import Store from 'electron-store'

import type {
  BrowserShellWorkOSAuthOAuthProvider,
  BrowserShellWorkOSAuthPasswordRequest,
  BrowserShellWorkOSAuthPasswordResult,
  BrowserShellWorkOSAuthSession,
  BrowserShellWorkOSAuthSignInRequest,
  BrowserShellWorkOSAuthVerifyEmailRequest,
} from '@shared/workos-auth/contracts'
import {
  isWorkOSAuthCallbackUrl,
  parseWorkOSAuthCallbackUrl,
  validateWorkOSAuthCallbackState,
} from './callback-url'
import { WORKOS_AUTH_REDIRECT_URI } from './protocol'
import type {
  AccessTokenPayload,
  StoredWorkOSAuthSession,
  BrowserShellWorkOSAuthBackendResponse,
  WorkOSAuthCallbackResult,
  WorkOSAuthEndpoint,
  WorkOSAuthSessionTokenResponse,
  WorkOSAuthStoreSchema,
} from './types'

export { isWorkOSAuthCallbackUrl, WORKOS_AUTH_REDIRECT_URI }
export { WORKOS_AUTH_PROTOCOL } from './protocol'
export type { WorkOSAuthCallbackResult } from './types'

function requireConfig(name: string, value: string | undefined): string {
  const trimmed = value?.trim()
  if (!trimmed) throw new Error(`Missing required Sol auth config: ${name}`)
  return trimmed
}

const CLIENT_ID = requireConfig('MAIN_VITE_WORKOS_CLIENT_ID', import.meta.env.MAIN_VITE_WORKOS_CLIENT_ID)
const BACKEND_BASE_URL = requireConfig(
  'MAIN_VITE_INSPECTOR_API_BASE_URL',
  import.meta.env.MAIN_VITE_INSPECTOR_API_BASE_URL,
).replace(/\/$/, '')
const PKCE_TTL_MS = 10 * 60 * 1000
const TOKEN_REFRESH_BUFFER_MS = 10 * 1000
const AUTH_HTTP_TIMEOUT_MS = 30_000
const AUTH_DEBUG_ENABLED = process.env.SOL_WORKOS_AUTH_DEBUG === '1'
const AUTH_LOG_PREFIX = '[browser-shell:workos-auth]'

const workos = createWorkOS({ clientId: CLIENT_ID })
const store = new Store<WorkOSAuthStoreSchema>({
  name: 'workos-auth-session',
  encryptionKey: safeStorage.isEncryptionAvailable()
    ? safeStorage.encryptString('workos-auth-session-key').toString('base64')
    : undefined,
  defaults: { session: null, pkce: null },
})

let inflightRefresh: Promise<BrowserShellWorkOSAuthSession> | null = null

function authDebug(event: string, detail: Record<string, unknown> = {}): void {
  if (!AUTH_DEBUG_ENABLED) return
  console.info(AUTH_LOG_PREFIX, event, detail)
}

function authStartupDebug(event: string, detail: Record<string, unknown> = {}): void {
  const payload = {
    event: `workos-auth:${event}`,
    source: 'main:workos-auth',
    at: new Date().toISOString(),
    uptimeMs: Math.round(process.uptime() * 1000),
    pid: process.pid,
    ...detail,
  }
  try {
    console.info('[browser-shell:startup]', JSON.stringify(payload))
  } catch {
    console.info('[browser-shell:startup]', `workos-auth:${event}`, detail)
  }
}

function redactedTextPreview(text: string): string {
  return text
    .slice(0, 700)
    .replace(/("(?:accessToken|refreshToken|pendingAuthenticationToken|codeVerifier|password)"\s*:\s*")[^"]+/gi, '$1[redacted]')
}

function describeAuthError(error: unknown, depth = 0): Record<string, unknown> {
  if (!(error instanceof Error)) return { error: String(error) }
  const withCause = error as Error & {
    cause?: unknown
    code?: string
    errno?: number
    syscall?: string
    address?: string
    port?: number
    errors?: unknown[]
  }
  return {
    name: error.name,
    message: error.message,
    code: withCause.code,
    errno: withCause.errno,
    syscall: withCause.syscall,
    address: withCause.address,
    port: withCause.port,
    cause: depth < 3 && withCause.cause instanceof Error
      ? describeAuthError(withCause.cause, depth + 1)
      : withCause.cause,
    errors: depth < 3 && Array.isArray(withCause.errors)
      ? withCause.errors.map((nestedError) => describeAuthError(nestedError, depth + 1))
      : undefined,
  }
}

function authRequestUrl(path: WorkOSAuthEndpoint): string {
  return `${BACKEND_BASE_URL}/api/auth/workos/${path}`
}

function describeRequestBody(body: Record<string, unknown>): Record<string, unknown> {
  return {
    bodyKeys: Object.keys(body),
    hasEmail: typeof body.email === 'string' && body.email.length > 0,
    hasPassword: typeof body.password === 'string' && body.password.length > 0,
    hasCode: typeof body.code === 'string' && body.code.length > 0,
    hasCodeVerifier: typeof body.codeVerifier === 'string' && body.codeVerifier.length > 0,
    hasRefreshToken: typeof body.refreshToken === 'string' && body.refreshToken.length > 0,
    hasPendingAuthenticationToken:
      typeof body.pendingAuthenticationToken === 'string' && body.pendingAuthenticationToken.length > 0,
  }
}

authDebug('config:loaded', {
  clientId: CLIENT_ID,
  backendBaseUrl: BACKEND_BASE_URL,
  redirectUri: WORKOS_AUTH_REDIRECT_URI,
  timeoutMs: AUTH_HTTP_TIMEOUT_MS,
  platform: process.platform,
})

function parseJwtPayload(token: string): AccessTokenPayload {
  const parts = token.split('.')
  if (parts.length !== 3 || !parts[1]) throw new Error('WorkOS access token is not a JWT')
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<string, unknown>
  if (typeof payload.exp !== 'number') throw new Error('WorkOS access token is missing exp')
  if (typeof payload.sid !== 'string' || !payload.sid) throw new Error('WorkOS access token is missing sid')
  return { exp: payload.exp, sid: payload.sid }
}

function getTokenExpiresAt(accessToken: string): number {
  return parseJwtPayload(accessToken).exp * 1000
}

function getSessionIdFromToken(accessToken: string): string {
  const { sid } = parseJwtPayload(accessToken)
  return sid
}

function assertStoredSession(session: StoredWorkOSAuthSession): void {
  if (typeof session.sessionId !== 'string' || !session.sessionId) {
    throw new Error('Stored WorkOS session is missing sessionId')
  }
  if (typeof session.expiresAt !== 'number') {
    throw new Error('Stored WorkOS session is missing expiresAt')
  }
}

export function getSessionId(): string | null {
  const session = store.get('session')
  if (!session?.accessToken) return null
  assertStoredSession(session)
  return session.sessionId
}

function toPublicSession(session: StoredWorkOSAuthSession | null): BrowserShellWorkOSAuthSession {
  if (!session) {
    return {
      authenticated: false,
      user: null,
      expiresAt: null,
      sessionId: null,
    }
  }

  assertStoredSession(session)
  return {
    authenticated: true,
    user: session.user,
    expiresAt: session.expiresAt,
    sessionId: session.sessionId,
  }
}

function createStoredSession(
  response: WorkOSAuthSessionTokenResponse,
): StoredWorkOSAuthSession {
  return {
    accessToken: response.accessToken,
    refreshToken: response.refreshToken,
    user: response.user,
    sessionId: getSessionIdFromToken(response.accessToken),
    expiresAt: getTokenExpiresAt(response.accessToken),
  }
}

function persistTokenResponse(
  response: BrowserShellWorkOSAuthBackendResponse,
): BrowserShellWorkOSAuthSession {
  authDebug('token-response:received', {
    hasAccessToken: 'accessToken' in response && Boolean(response.accessToken),
    hasRefreshToken: 'refreshToken' in response && Boolean(response.refreshToken),
    hasUser: 'user' in response && Boolean(response.user),
    needsEmailVerification: 'needsEmailVerification' in response ? response.needsEmailVerification : undefined,
  })
  if (!('accessToken' in response) || !response.accessToken || !response.refreshToken) {
    throw new Error('Auth response did not include tokens')
  }

  const session = createStoredSession(response)
  store.delete('pkce')
  store.set('session', session)
  authDebug('session:persisted', {
    userId: session.user.id,
    sessionId: session.sessionId,
    expiresAt: session.expiresAt,
  })
  return toPublicSession(session)
}

function randomState(): string {
  return randomBytes(32).toString('base64url')
}

async function postAuthJson(
  path: WorkOSAuthEndpoint,
  body: Record<string, unknown>,
): Promise<BrowserShellWorkOSAuthBackendResponse> {
  const url = authRequestUrl(path)
  const startedAt = Date.now()
  authDebug('backend-request:start', {
    path,
    url,
    clientId: CLIENT_ID,
    timeoutMs: AUTH_HTTP_TIMEOUT_MS,
    ...describeRequestBody(body),
  })

  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(AUTH_HTTP_TIMEOUT_MS),
    })
  } catch (error) {
    authDebug('backend-request:fetch-error', {
      path,
      url,
      elapsedMs: Date.now() - startedAt,
      ...describeAuthError(error),
    })
    if ((error as { name?: string })?.name === 'TimeoutError') {
      throw new Error(`Sol auth timed out after ${AUTH_HTTP_TIMEOUT_MS / 1000}s. Check your connection and try again.`)
    }
    throw error
  }

  let text = ''
  try {
    text = await response.text()
  } catch (error) {
    authDebug('backend-request:read-error', {
      path,
      url,
      elapsedMs: Date.now() - startedAt,
      status: response.status,
      ...describeAuthError(error),
    })
    throw error
  }

  authDebug('backend-request:response', {
    path,
    url,
    elapsedMs: Date.now() - startedAt,
    status: response.status,
    ok: response.ok,
    contentType: response.headers.get('content-type'),
    responseBytes: Buffer.byteLength(text),
    responsePreview: response.ok ? undefined : redactedTextPreview(text),
  })

  let parsed: Partial<BrowserShellWorkOSAuthBackendResponse> = {}
  try {
    parsed = text
      ? JSON.parse(text) as Partial<BrowserShellWorkOSAuthBackendResponse>
      : {}
  } catch (error) {
    authDebug('backend-request:json-error', {
      path,
      url,
      status: response.status,
      responsePreview: redactedTextPreview(text),
      ...describeAuthError(error),
    })
    throw error
  }

  if (!response.ok) {
    throw new Error(parsed.error || text || `Sol auth failed with HTTP ${response.status}`)
  }
  return parsed as BrowserShellWorkOSAuthBackendResponse
}

export async function getSignInUrl(request: BrowserShellWorkOSAuthSignInRequest = {}): Promise<string> {
  const { codeVerifier, codeChallenge } = await workos.pkce.generate()
  const state = randomState()
  const provider: BrowserShellWorkOSAuthOAuthProvider = request.provider ?? 'authkit'
  const loginHint = request.loginHint?.trim()
  const screenHint = provider === 'authkit' ? request.screenHint : undefined

  store.set('pkce', { codeVerifier, state, expiresAt: Date.now() + PKCE_TTL_MS })
  authDebug('authorization-url:create', {
    provider,
    clientId: CLIENT_ID,
    backendBaseUrl: BACKEND_BASE_URL,
    redirectUri: WORKOS_AUTH_REDIRECT_URI,
    hasLoginHint: Boolean(loginHint),
    screenHint,
    stateLength: state.length,
    pkceExpiresAt: Date.now() + PKCE_TTL_MS,
    codeChallengeLength: codeChallenge.length,
  })

  const authorizationUrl = workos.userManagement.getAuthorizationUrl({
    redirectUri: WORKOS_AUTH_REDIRECT_URI,
    codeChallenge,
    codeChallengeMethod: 'S256',
    provider,
    state,
    loginHint: loginHint || undefined,
    screenHint,
  })
  const parsedAuthorizationUrl = new URL(authorizationUrl)
  authDebug('authorization-url:created', {
    origin: parsedAuthorizationUrl.origin,
    pathname: parsedAuthorizationUrl.pathname,
    searchParams: Array.from(parsedAuthorizationUrl.searchParams.keys()),
  })
  return authorizationUrl
}

export async function handleCallback(code: string, state: string | null): Promise<BrowserShellWorkOSAuthSession> {
  const pkce = store.get('pkce')
  if (!pkce) throw new Error('No PKCE state found')
  if (pkce.expiresAt < Date.now()) {
    store.delete('pkce')
    throw new Error('PKCE expired')
  }
  const stateValidation = validateWorkOSAuthCallbackState(state, pkce.state)
  if (!stateValidation.ok) throw new Error(stateValidation.error)
  authDebug('callback:validated', {
    hasCode: Boolean(code),
    codeLength: code.length,
    hasState: Boolean(state),
    stateLength: state?.length ?? 0,
    pkceExpiresInMs: pkce.expiresAt - Date.now(),
  })

  const auth = await postAuthJson('exchange', {
    code,
    codeVerifier: pkce.codeVerifier,
  })
  authDebug('callback:exchange-complete', {
    hasAccessToken: 'accessToken' in auth && Boolean(auth.accessToken),
    hasRefreshToken: 'refreshToken' in auth && Boolean(auth.refreshToken),
    hasUser: 'user' in auth && Boolean(auth.user),
    needsEmailVerification: 'needsEmailVerification' in auth ? auth.needsEmailVerification : undefined,
  })
  return persistTokenResponse(auth)
}

export async function handleCallbackUrl(rawUrl: string): Promise<WorkOSAuthCallbackResult> {
  const parsed = parseWorkOSAuthCallbackUrl(rawUrl)
  authDebug('callback-url:parsed', {
    ok: parsed.ok,
    hasCode: parsed.ok ? Boolean(parsed.code) : false,
    hasState: parsed.ok ? Boolean(parsed.state) : false,
    error: parsed.ok ? undefined : parsed.error,
  })
  if (!parsed.ok) return { success: false, error: parsed.error }

  try {
    return { success: true, session: await handleCallback(parsed.code, parsed.state) }
  } catch (error) {
    authDebug('callback-url:failed', describeAuthError(error))
    return { success: false, error: error instanceof Error ? error.message : String(error) }
  }
}

async function refreshSession(session: StoredWorkOSAuthSession): Promise<BrowserShellWorkOSAuthSession> {
  const startedAt = Date.now()
  authStartupDebug('session-refresh:start', {
    sessionId: session.sessionId,
    expiresAt: session.expiresAt,
  })
  authDebug('session:refresh:start', {
    sessionId: session.sessionId,
    expiresAt: session.expiresAt,
  })
  const refreshed = await postAuthJson('refresh', {
    refreshToken: session.refreshToken,
  })
  const publicSession = persistTokenResponse(refreshed)
  authStartupDebug('session-refresh:resolved', {
    elapsedMs: Date.now() - startedAt,
    authenticated: publicSession.authenticated,
    sessionId: publicSession.sessionId,
    expiresAt: publicSession.expiresAt,
  })
  return publicSession
}

export async function getSession(): Promise<BrowserShellWorkOSAuthSession> {
  const startedAt = Date.now()
  authStartupDebug('session-get:start')
  const session = store.get('session')
  if (!session?.accessToken) {
    authDebug('session:get', { authenticated: false })
    authStartupDebug('session-get:no-session', {
      elapsedMs: Date.now() - startedAt,
    })
    return toPublicSession(null)
  }
  assertStoredSession(session)

  const expiresAt = session.expiresAt
  const tokenExpired = Date.now() > expiresAt - TOKEN_REFRESH_BUFFER_MS
  authDebug('session:get', {
    authenticated: true,
    sessionId: session.sessionId,
    expiresAt,
    tokenExpired,
  })
  if (!tokenExpired) {
    const publicSession = toPublicSession(session)
    authStartupDebug('session-get:stored-session', {
      elapsedMs: Date.now() - startedAt,
      authenticated: publicSession.authenticated,
      sessionId: publicSession.sessionId,
      expiresAt: publicSession.expiresAt,
      tokenExpired,
    })
    return publicSession
  }

  try {
    if (!inflightRefresh) {
      authStartupDebug('session-get:refresh-create', {
        elapsedMs: Date.now() - startedAt,
        sessionId: session.sessionId,
        expiresAt: session.expiresAt,
      })
      inflightRefresh = refreshSession(session).finally(() => {
        inflightRefresh = null
      })
    } else {
      authStartupDebug('session-get:refresh-reuse', {
        elapsedMs: Date.now() - startedAt,
        sessionId: session.sessionId,
      })
    }
    const publicSession = await inflightRefresh
    authStartupDebug('session-get:refresh-resolved', {
      elapsedMs: Date.now() - startedAt,
      authenticated: publicSession.authenticated,
      sessionId: publicSession.sessionId,
      expiresAt: publicSession.expiresAt,
    })
    return publicSession
  } catch (error) {
    authDebug('session:refresh-failed', describeAuthError(error))
    authStartupDebug('session-get:refresh-failed', {
      elapsedMs: Date.now() - startedAt,
      error: describeAuthError(error),
    })
    clearSession()
    return toPublicSession(null)
  }
}

function classifyPasswordError(error: unknown): BrowserShellWorkOSAuthPasswordResult {
  const message = error instanceof Error ? error.message : String(error)
  const lower = message.toLowerCase()
  if (lower.includes('organization') || lower.includes('mfa') || lower.includes('sso')) {
    return {
      success: false,
      reason: 'unsupported-auth-branch',
      error: 'This account needs an additional AuthKit step. Continue in the browser to finish signing in.',
    }
  }
  if (
    lower.includes('invalid') ||
    lower.includes('password') ||
    lower.includes('credential') ||
    lower.includes('authentication') ||
    lower.includes('verification')
  ) {
    return { success: false, reason: 'invalid-credentials', error: message }
  }
  if (lower.includes('fetch') || lower.includes('network') || lower.includes('timed out')) {
    return { success: false, reason: 'network-error', error: message }
  }
  return { success: false, reason: 'unknown-error', error: message }
}

async function passwordAuth(
  endpoint: 'password' | 'signup',
  request: BrowserShellWorkOSAuthPasswordRequest,
): Promise<BrowserShellWorkOSAuthPasswordResult> {
  const email = request.email.trim().toLowerCase()
  const password = request.password
  if (!email || !password) {
    return {
      success: false,
      reason: 'invalid-credentials',
      error: 'Enter your email and password.',
    }
  }

  try {
    authDebug('password-auth:start', {
      endpoint,
      hasEmail: Boolean(email),
      hasPassword: Boolean(password),
    })
    const response = await postAuthJson(endpoint, { email, password })
    if (response.needsEmailVerification) {
      if (!response.pendingAuthenticationToken || !response.email) {
        throw new Error('Auth response did not include email verification metadata')
      }
      return {
        success: false,
        reason: 'email-verification-required',
        pendingAuthenticationToken: response.pendingAuthenticationToken,
        email: response.email,
        error: 'Enter the verification code WorkOS sent to your email.',
      }
    }
    return { success: true, session: persistTokenResponse(response) }
  } catch (error) {
    authDebug('password-auth:failed', {
      endpoint,
      ...describeAuthError(error),
    })
    return classifyPasswordError(error)
  }
}

export function passwordSignIn(request: BrowserShellWorkOSAuthPasswordRequest): Promise<BrowserShellWorkOSAuthPasswordResult> {
  return passwordAuth('password', request)
}

export function passwordSignUp(request: BrowserShellWorkOSAuthPasswordRequest): Promise<BrowserShellWorkOSAuthPasswordResult> {
  return passwordAuth('signup', request)
}

export async function verifyEmail(
  request: BrowserShellWorkOSAuthVerifyEmailRequest,
): Promise<BrowserShellWorkOSAuthPasswordResult> {
  const pendingAuthenticationToken = request.pendingAuthenticationToken.trim()
  const code = request.code.trim()
  if (!pendingAuthenticationToken || !code) {
    return {
      success: false,
      reason: 'invalid-credentials',
      error: 'Enter the verification code from your email.',
    }
  }

  try {
    authDebug('verify-email:start', {
      hasPendingAuthenticationToken: Boolean(pendingAuthenticationToken),
      hasCode: Boolean(code),
    })
    const response = await postAuthJson('verify-email', { pendingAuthenticationToken, code })
    return { success: true, session: persistTokenResponse(response) }
  } catch (error) {
    authDebug('verify-email:failed', describeAuthError(error))
    return classifyPasswordError(error)
  }
}

export function clearSession(): void {
  authDebug('session:clear')
  store.delete('session')
  store.delete('pkce')
}

export function getLogoutUrl(sessionId: string): string {
  return workos.userManagement.getLogoutUrl({ sessionId })
}
