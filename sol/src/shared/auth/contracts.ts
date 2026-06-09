import type { BrowserShellBrowserSurface } from '@shared/browser-surfaces/contracts'

export const AUTH_SHOW_DIALOG_CHANNEL = 'browser-shell:auth:show-dialog'
export const AUTH_GET_STATUS_CHANNEL = 'browser-shell:auth:get-status'
export const AUTH_START_LOGIN_CHANNEL = 'browser-shell:auth:start-login'
export const AUTH_PASSWORD_LOGIN_CHANNEL = 'browser-shell:auth:password-login'
export const AUTH_PASSWORD_SIGNUP_CHANNEL = 'browser-shell:auth:password-signup'
export const AUTH_PASSWORD_VERIFY_EMAIL_CHANNEL = 'browser-shell:auth:password-verify-email'
export const AUTH_LOGOUT_CHANNEL = 'browser-shell:auth:logout'
export const AUTH_CHANGED_EVENT = 'browser-shell:auth:changed'

export type BrowserShellAuthKind = 'http' | 'proxy'
export type BrowserShellAuthScreenHint = 'sign-in' | 'sign-up'
export type BrowserShellAuthOAuthProvider = 'authkit' | 'GoogleOAuth' | 'GitHubOAuth'

export interface BrowserShellAuthUser {
  id: string
  email: string
  name?: string
}

export type BrowserShellAuthStatus =
  | {
      authenticated: true
      user?: BrowserShellAuthUser
    }
  | {
      authenticated: false
      reason?:
        | 'checking'
        | 'no-stored-tokens'
        | 'token-store-unreadable'
        | 'refresh-token-missing'
        | 'refresh-failed'
        | 'refresh-expired'
      message?: string
    }

export interface BrowserShellAuthLoginRequest {
  screenHint?: BrowserShellAuthScreenHint
  loginHint?: string
  provider?: BrowserShellAuthOAuthProvider
}

export interface BrowserShellAuthPasswordLoginRequest {
  email: string
  password: string
}

export interface BrowserShellAuthPasswordVerifyEmailRequest {
  pendingAuthenticationToken: string
  code: string
}

export type BrowserShellAuthLoginResult =
  | {
      ok: true
      user?: BrowserShellAuthUser
    }
  | {
      ok: false
      reason: 'email-verification-required'
      pendingAuthenticationToken: string
      email?: string
      message?: string
    }
  | {
      ok: false
      reason?: 'timeout' | 'aborted' | 'state-mismatch' | 'exchange-failed' | 'callback-error'
      message?: string
    }

export interface BrowserShellAuthDialogRequest {
  kind: BrowserShellAuthKind
  origin: string
  browserSurface?: BrowserShellBrowserSurface
  scheme: string
  realm: string
  host: string
  port: number
  isProxy: boolean
  url: string
  firstAttempt: boolean
}

export type BrowserShellAuthDialogResponse =
  | { action: 'cancel' }
  | { action: 'credentials'; username: string; password: string }
