export const WORKOS_AUTH_GET_SESSION_CHANNEL = 'browser-shell:workos-auth:get-session'
export const WORKOS_AUTH_SIGN_IN_CHANNEL = 'browser-shell:workos-auth:sign-in'
export const WORKOS_AUTH_PASSWORD_SIGN_IN_CHANNEL = 'browser-shell:workos-auth:password-sign-in'
export const WORKOS_AUTH_PASSWORD_SIGN_UP_CHANNEL = 'browser-shell:workos-auth:password-sign-up'
export const WORKOS_AUTH_VERIFY_EMAIL_CHANNEL = 'browser-shell:workos-auth:verify-email'
export const WORKOS_AUTH_SIGN_OUT_CHANNEL = 'browser-shell:workos-auth:sign-out'
export const WORKOS_AUTH_CHANGED_EVENT = 'browser-shell:workos-auth:changed'

export type BrowserShellWorkOSAuthScreenHint = 'sign-in' | 'sign-up'
export type BrowserShellWorkOSAuthOAuthProvider = 'authkit' | 'GoogleOAuth'

export type BrowserShellWorkOSAuthUser = {
  id: string
  email: string
  firstName?: string
  lastName?: string
  profilePictureUrl?: string
  emailVerified?: boolean
}

export type BrowserShellWorkOSAuthSession = {
  authenticated: boolean
  user: BrowserShellWorkOSAuthUser | null
  expiresAt: number | null
  sessionId: string | null
}

export type BrowserShellWorkOSAuthSignInRequest = {
  screenHint?: BrowserShellWorkOSAuthScreenHint
  loginHint?: string
  provider?: BrowserShellWorkOSAuthOAuthProvider
}

export type BrowserShellWorkOSAuthPasswordRequest = {
  email: string
  password: string
}

export type BrowserShellWorkOSAuthVerifyEmailRequest = {
  pendingAuthenticationToken: string
  code: string
}

export type BrowserShellWorkOSAuthActionResult =
  | { success: true; session?: BrowserShellWorkOSAuthSession }
  | { success: false; error: string }

export type BrowserShellWorkOSAuthPasswordResult =
  | { success: true; session: BrowserShellWorkOSAuthSession }
  | {
      success: false
      reason: 'email-verification-required'
      pendingAuthenticationToken: string
      email?: string
      error?: string
    }
  | {
      success: false
      reason: 'unsupported-auth-branch' | 'invalid-credentials' | 'network-error' | 'unknown-error'
      error: string
    }
