import { safeStorage } from 'electron'
import { createWorkOS } from '@workos-inc/node'
import Store from 'electron-store'
import type { User } from '@workos-inc/node'

import type {
  BrowserShellWorkOSAuthScreenHint,
  BrowserShellWorkOSAuthSession,
  BrowserShellWorkOSAuthUser,
} from '@shared/workos-auth/contracts'

export const WORKOS_AUTH_PROTOCOL = 'sol-workos-auth'
export const WORKOS_AUTH_CALLBACK_HOST = 'callback'
export const WORKOS_AUTH_REDIRECT_URI = `${WORKOS_AUTH_PROTOCOL}://${WORKOS_AUTH_CALLBACK_HOST}`

const CLIENT_ID = import.meta.env.MAIN_VITE_WORKOS_CLIENT_ID
const PKCE_TTL_MS = 10 * 60 * 1000
const TOKEN_REFRESH_BUFFER_MS = 10 * 1000

type StoreSchema = {
  session: {
    accessToken: string
    refreshToken: string
    user: User
  } | null
  pkce: {
    codeVerifier: string
    expiresAt: number
  } | null
}

export type WorkOSAuthCallbackResult =
  | { success: true; session: BrowserShellWorkOSAuthSession }
  | { success: false; error: string }

type AccessTokenPayload = { exp: number; sid?: string }

const workos = createWorkOS({ clientId: CLIENT_ID })
const store = new Store<StoreSchema>({
  name: 'workos-auth-session',
  encryptionKey: safeStorage.isEncryptionAvailable()
    ? safeStorage.encryptString('workos-auth-session-key').toString('base64')
    : undefined,
  defaults: { session: null, pkce: null },
})

function parseJwtPayload(token: string): AccessTokenPayload {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString()) as AccessTokenPayload
}

function getTokenExpiresAt(accessToken: string): number {
  return parseJwtPayload(accessToken).exp * 1000
}

export function getSessionId(): string | null {
  const session = store.get('session')
  if (!session?.accessToken) return null
  const { sid } = parseJwtPayload(session.accessToken)
  return sid ?? null
}

function toPublicUser(user: User): BrowserShellWorkOSAuthUser {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    profilePictureUrl: user.profilePictureUrl,
    emailVerified: user.emailVerified,
  }
}

function toPublicSession(session: StoreSchema['session']): BrowserShellWorkOSAuthSession {
  if (!session) {
    return {
      authenticated: false,
      user: null,
      expiresAt: null,
      sessionId: null,
    }
  }

  return {
    authenticated: true,
    user: toPublicUser(session.user),
    expiresAt: getTokenExpiresAt(session.accessToken),
    sessionId: getSessionId(),
  }
}

export function parseWorkOSAuthCallbackUrl(rawUrl: string):
  | { ok: true; code: string }
  | { ok: false; error: string; isAuthCallback: boolean } {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return { ok: false, error: 'Invalid callback URL', isAuthCallback: false }
  }

  if (parsed.protocol !== `${WORKOS_AUTH_PROTOCOL}:`) {
    return { ok: false, error: 'Unsupported callback scheme', isAuthCallback: false }
  }

  if (parsed.hostname !== WORKOS_AUTH_CALLBACK_HOST || (parsed.pathname && parsed.pathname !== '/')) {
    return { ok: false, error: 'Unsupported WorkOS auth callback URL', isAuthCallback: true }
  }

  const providerError = parsed.searchParams.get('error')
  if (providerError) {
    return {
      ok: false,
      error: parsed.searchParams.get('error_description') || providerError,
      isAuthCallback: true,
    }
  }

  const code = parsed.searchParams.get('code')
  if (!code) {
    return { ok: false, error: 'No authorization code in callback', isAuthCallback: true }
  }

  return { ok: true, code }
}

export function isWorkOSAuthCallbackUrl(rawUrl: string): boolean {
  const result = parseWorkOSAuthCallbackUrl(rawUrl)
  if (result.ok) return true
  return result.isAuthCallback
}

export async function getSignInUrl(screenHint: BrowserShellWorkOSAuthScreenHint = 'sign-in'): Promise<string> {
  const { codeVerifier, codeChallenge } = await workos.pkce.generate()
  store.set('pkce', { codeVerifier, expiresAt: Date.now() + PKCE_TTL_MS })

  return workos.userManagement.getAuthorizationUrl({
    redirectUri: WORKOS_AUTH_REDIRECT_URI,
    codeChallenge,
    codeChallengeMethod: 'S256',
    provider: 'authkit',
    screenHint,
  })
}

export async function handleCallback(code: string): Promise<BrowserShellWorkOSAuthSession> {
  const pkce = store.get('pkce')
  if (!pkce) throw new Error('No PKCE state found')
  if (pkce.expiresAt < Date.now()) {
    store.delete('pkce')
    throw new Error('PKCE expired')
  }

  const auth = await workos.userManagement.authenticateWithCode({
    code,
    codeVerifier: pkce.codeVerifier,
  })

  const session = {
    accessToken: auth.accessToken,
    refreshToken: auth.refreshToken,
    user: auth.user,
  }

  store.delete('pkce')
  store.set('session', session)

  return toPublicSession(session)
}

export async function handleCallbackUrl(rawUrl: string): Promise<WorkOSAuthCallbackResult> {
  const parsed = parseWorkOSAuthCallbackUrl(rawUrl)
  if (!parsed.ok) return { success: false, error: parsed.error }

  try {
    return { success: true, session: await handleCallback(parsed.code) }
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) }
  }
}

export async function getSession(): Promise<BrowserShellWorkOSAuthSession> {
  const session = store.get('session')
  if (!session?.accessToken) return toPublicSession(null)

  const expiresAt = getTokenExpiresAt(session.accessToken)
  const tokenExpired = Date.now() > expiresAt - TOKEN_REFRESH_BUFFER_MS
  if (!tokenExpired) return toPublicSession(session)

  try {
    const refreshed = await workos.userManagement.authenticateWithRefreshToken({
      clientId: CLIENT_ID,
      refreshToken: session.refreshToken,
    })
    const nextSession = {
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken,
      user: refreshed.user,
    }
    store.set('session', nextSession)
    return toPublicSession(nextSession)
  } catch {
    clearSession()
    return toPublicSession(null)
  }
}

export function clearSession(): void {
  store.delete('session')
  store.delete('pkce')
}

export function getLogoutUrl(sessionId: string): string {
  return workos.userManagement.getLogoutUrl({ sessionId })
}
