export const WORKOS_AUTH_GET_SESSION_CHANNEL = 'browser-shell:workos-auth:get-session'
export const WORKOS_AUTH_SIGN_IN_CHANNEL = 'browser-shell:workos-auth:sign-in'
export const WORKOS_AUTH_SIGN_OUT_CHANNEL = 'browser-shell:workos-auth:sign-out'
export const WORKOS_AUTH_CHANGED_EVENT = 'browser-shell:workos-auth:changed'

export type BrowserShellWorkOSAuthScreenHint = 'sign-in' | 'sign-up'

export type BrowserShellWorkOSAuthUser = {
  id: string
  email: string
  firstName: string | null
  lastName: string | null
  profilePictureUrl: string | null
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
}

export type BrowserShellWorkOSAuthActionResult = {
  success: boolean
  error?: string
}
