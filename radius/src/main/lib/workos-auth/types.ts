import type {
  BrowserShellWorkOSAuthPendingEmailVerification,
  WorkOSAuthEmailVerificationRequiredResponse,
  WorkOSAuthOAuthEmailVerificationBypassedResponse,
  WorkOSAuthSessionTokenResponse,
  WorkOSAuthTokenResponse,
  WorkOSAuthUser,
} from '@inspector/contracts'
import type {
  BrowserShellWorkOSAuthSession,
  BrowserShellWorkOSAuthUser,
} from '@shared/workos-auth/contracts'

export type WorkOSAuthCallbackResult =
  | { success: true; session: BrowserShellWorkOSAuthSession }
  | {
      success: false
      error: string
      retryExternalUrl?: string
      pendingEmailVerification?: BrowserShellWorkOSAuthPendingEmailVerification
    }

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
  provider?: string
  loginHint?: string
  providerRetryCount?: number
}

export type WorkOSAuthStoreSchema = {
  session: StoredWorkOSAuthSession | null
  pkce: StoredWorkOSAuthPkce | null
}

export type BrowserShellWorkOSAuthBackendResponse =
  | (WorkOSAuthSessionTokenResponse & {
      needsEmailVerification?: false
      error?: string
      code?: string
    })
  | (WorkOSAuthEmailVerificationRequiredResponse & {
      error?: string
      code?: string
    })
  | (WorkOSAuthOAuthEmailVerificationBypassedResponse & {
      error?: string
      code?: string
    })

export type { WorkOSAuthSessionTokenResponse, WorkOSAuthUser, WorkOSAuthTokenResponse }

export type WorkOSAuthEndpoint = 'exchange' | 'password' | 'refresh' | 'signup' | 'verify-email'
