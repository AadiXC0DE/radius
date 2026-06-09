import type {
  BrowserShellWorkOSAuthSession,
  BrowserShellWorkOSAuthUser,
} from '@shared/workos-auth/contracts'

export type WorkOSAuthCallbackResult =
  | { success: true; session: BrowserShellWorkOSAuthSession }
  | { success: false; error: string }

export type AccessTokenPayload = {
  exp: number
  sid: string
}

export type StoredWorkOSAuthUser = BrowserShellWorkOSAuthUser

export type StoredWorkOSAuthSession = {
  accessToken: string
  refreshToken: string
  user: StoredWorkOSAuthUser
  sessionId: string
  expiresAt: number
}

export type StoredWorkOSAuthPkce = {
  codeVerifier: string
  state: string
  expiresAt: number
}

export type WorkOSAuthStoreSchema = {
  session: StoredWorkOSAuthSession | null
  pkce: StoredWorkOSAuthPkce | null
}

export type WorkOSAuthTokenUser = {
  id: string
  email: string
  firstName?: string
  lastName?: string
  profilePictureUrl?: string
  emailVerified?: boolean
}

export type WorkOSAuthTokenResponse = {
  accessToken: string
  refreshToken: string
  user?: WorkOSAuthTokenUser
  needsEmailVerification?: boolean
  pendingAuthenticationToken?: string
  email?: string
  error?: string
  code?: string
}

export type WorkOSAuthEndpoint = 'exchange' | 'password' | 'refresh' | 'signup' | 'verify-email'
