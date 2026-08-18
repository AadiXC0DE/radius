import { app, BrowserWindow, shell } from 'electron'
import { resolve } from 'node:path'

import {
  WORKOS_AUTH_CHANGED_EVENT,
  type BrowserShellWorkOSAuthActionResult,
  type BrowserShellWorkOSAuthPasswordRequest,
  type BrowserShellWorkOSAuthPasswordResult,
  type BrowserShellWorkOSAuthSession,
  type BrowserShellWorkOSAuthSignInRequest,
  type BrowserShellWorkOSAuthVerifyEmailRequest,
} from '@shared/workos-auth/contracts'

import {
  clearSession,
  getLogoutUrl,
  getSession,
  getSessionId,
  getSignInUrl,
  handleCallbackUrl,
  isWorkOSAuthCallbackUrl,
  passwordSignIn,
  passwordSignUp,
  verifyEmail,
  WORKOS_AUTH_PROTOCOL,
  workOSAuthUserFacingErrorMessage,
  type WorkOSAuthCallbackResult,
} from './auth'
import {
  registerWorkOSAuthIpcHandlers as registerWorkOSAuthIpcAdapters,
  type WorkOSAuthIpcHandlers,
} from './ipc-handlers'
import { startMacAuthSession, type MacAuthSessionResult } from './native-auth-session'

export { isWorkOSAuthCallbackUrl, WORKOS_AUTH_PROTOCOL } from './auth'
export { getAccessToken as getWorkOSAuthAccessToken } from './auth'

type WorkOSAuthRuntime = {
  onChanged?: () => void
}

type WorkOSAuthCallbackOptions = {
  focusFirstWindowOnSuccess?: boolean
}

type WorkOSAuthSignInOptions = {
  focusFirstWindowOnCallback?: boolean
}

type WorkOSAuthLaunchStrategy = 'native-auth-session' | 'external-browser'

let runtime: WorkOSAuthRuntime = {}
const AUTH_DEBUG_ENABLED = process.env.RADIUS_WORKOS_AUTH_DEBUG === '1'
const AUTH_BYPASS_ENABLED = process.env.RADIUS_AUTH_BYPASS === '1' && !app.isPackaged
const AUTH_LOG_PREFIX = '[browser-shell:workos-auth]'
const LOGOUT_HTTP_TIMEOUT_MS = 10_000
const NATIVE_CALLBACK_OWNER_TTL_MS = 60_000
let nativeWorkOSAuthCallbackOwnerActive = false
const nativeOwnedWorkOSAuthCallbackUrls = new Map<string, number>()

function authDebug(event: string, detail: Record<string, unknown> = {}): void {
  if (!AUTH_DEBUG_ENABLED) return
  console.info(AUTH_LOG_PREFIX, event, detail)
}

function createAuthBypassSession(): BrowserShellWorkOSAuthSession {
  return {
    authenticated: true,
    expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    pendingEmailVerification: null,
    sessionId: 'radius-auth-bypass',
    user: {
      email: 'dev@radius.local',
      emailVerified: true,
      firstName: 'Radius',
      id: 'radius-auth-bypass-user',
      lastName: 'Dev',
    },
  }
}

function pruneNativeOwnedWorkOSAuthCallbackUrls(now = Date.now()): void {
  for (const [url, expiresAt] of nativeOwnedWorkOSAuthCallbackUrls) {
    if (expiresAt <= now) nativeOwnedWorkOSAuthCallbackUrls.delete(url)
  }
}

function rememberNativeOwnedWorkOSAuthCallbackUrl(url: string): void {
  if (!isWorkOSAuthCallbackUrl(url)) return
  nativeOwnedWorkOSAuthCallbackUrls.set(url, Date.now() + NATIVE_CALLBACK_OWNER_TTL_MS)
}

function beginNativeWorkOSAuthCallbackOwner(): void {
  pruneNativeOwnedWorkOSAuthCallbackUrls()
  nativeWorkOSAuthCallbackOwnerActive = true
}

function finishNativeWorkOSAuthCallbackOwner(callbackUrl?: string): void {
  if (callbackUrl) rememberNativeOwnedWorkOSAuthCallbackUrl(callbackUrl)
  nativeWorkOSAuthCallbackOwnerActive = false
}

export function shouldHandleWorkOSAuthOpenUrlCallback(url: string): boolean {
  if (!isWorkOSAuthCallbackUrl(url)) return false
  pruneNativeOwnedWorkOSAuthCallbackUrls()
  authDebug('callback-url:open-url-received', {
    nativeOwnerActive: nativeWorkOSAuthCallbackOwnerActive,
    nativeOwnedCallbackCount: nativeOwnedWorkOSAuthCallbackUrls.size,
  })

  if (nativeWorkOSAuthCallbackOwnerActive) {
    rememberNativeOwnedWorkOSAuthCallbackUrl(url)
    authDebug('callback-url:open-url-owned-by-native-session')
    return false
  }

  if (nativeOwnedWorkOSAuthCallbackUrls.has(url)) {
    authDebug('callback-url:open-url-ignored-native-owned')
    return false
  }

  return true
}

function isDefaultAppProcess(): boolean {
  return Boolean((process as NodeJS.Process & { defaultApp?: boolean }).defaultApp)
}

function errorMessage(error: unknown): string {
  return workOSAuthUserFacingErrorMessage(error)
}

function describeActionError(error: unknown): Record<string, unknown> {
  if (!(error instanceof Error)) return { error: String(error) }
  const withCause = error as Error & { cause?: unknown; code?: string }
  return {
    name: error.name,
    message: error.message,
    code: withCause.code,
    cause: withCause.cause instanceof Error
      ? {
          name: withCause.cause.name,
          message: withCause.cause.message,
          code: (withCause.cause as Error & { code?: string }).code,
        }
      : withCause.cause,
  }
}

function authNavigationUrlSummary(rawUrl: string): Record<string, unknown> {
  try {
    const parsed = new URL(rawUrl)
    return {
      protocol: parsed.protocol,
      origin: parsed.origin === 'null' ? undefined : parsed.origin,
      host: parsed.host,
      pathname: parsed.pathname,
      queryKeys: Array.from(parsed.searchParams.keys()),
      isWorkOSCallback: isWorkOSAuthCallbackUrl(rawUrl),
    }
  } catch {
    return {
      invalidUrl: true,
      isWorkOSCallback: false,
    }
  }
}

function focusFirstWindow(): void {
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  if (!window || window.isDestroyed()) return
  if (window.isMinimized()) window.restore()
  window.focus()
}

function getWorkOSAuthLaunchStrategy(
  provider: BrowserShellWorkOSAuthSignInRequest['provider'],
): WorkOSAuthLaunchStrategy {
  if (provider === 'GitHubOAuth') return 'external-browser'
  return 'native-auth-session'
}

async function emitWorkOSAuthChanged(): Promise<void> {
  const session = await getSession()
  authDebug('auth-changed:emit', {
    authenticated: session.authenticated,
    sessionId: session.sessionId,
    windowCount: BrowserWindow.getAllWindows().length,
  })
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) continue
    window.webContents.send(WORKOS_AUTH_CHANGED_EVENT, session)
  }
  runtime.onChanged?.()
}

export function registerWorkOSAuthProtocol(): void {
  if (isDefaultAppProcess() && process.argv.length >= 2) {
    authDebug('protocol:register-default-app', {
      protocol: WORKOS_AUTH_PROTOCOL,
      execPath: process.execPath,
      appPath: resolve(process.argv[1]),
    })
    app.setAsDefaultProtocolClient(WORKOS_AUTH_PROTOCOL, process.execPath, [resolve(process.argv[1])])
    return
  }
  authDebug('protocol:register', {
    protocol: WORKOS_AUTH_PROTOCOL,
    execPath: process.execPath,
  })
  app.setAsDefaultProtocolClient(WORKOS_AUTH_PROTOCOL)
}

export async function getWorkOSAuthSession(): Promise<BrowserShellWorkOSAuthSession> {
  if (AUTH_BYPASS_ENABLED) return createAuthBypassSession()
  return getSession()
}

export async function signInToWorkOSAuth(
  request: BrowserShellWorkOSAuthSignInRequest = {},
  options: WorkOSAuthSignInOptions = {},
): Promise<BrowserShellWorkOSAuthActionResult> {
  try {
    const provider = request.provider ?? 'authkit'
    const launchStrategy = getWorkOSAuthLaunchStrategy(provider)
    authDebug('sign-in:start', {
      provider,
      launchStrategy,
      hasLoginHint: Boolean(request.loginHint?.trim()),
      screenHint: request.screenHint,
    })
    const url = await getSignInUrl(request)
    const parsedUrl = new URL(url)
    authDebug('sign-in:url-ready', {
      authorizationOrigin: parsedUrl.origin,
      authorizationPath: parsedUrl.pathname,
      authorizationSearchParams: Array.from(parsedUrl.searchParams.keys()),
    })

    if (launchStrategy === 'external-browser') {
      authDebug('sign-in:external-browser:start', {
        provider,
        ...authNavigationUrlSummary(url),
      })
      await shell.openExternal(url)
      authDebug('sign-in:external-browser:opened', { provider })
      return { success: true, pendingExternalBrowser: true }
    }

    beginNativeWorkOSAuthCallbackOwner()
    let nativeResult: MacAuthSessionResult
    try {
      nativeResult = await startMacAuthSession(url, WORKOS_AUTH_PROTOCOL)
    } catch (error) {
      finishNativeWorkOSAuthCallbackOwner()
      throw error
    }
    authDebug('sign-in:native-result', {
      type: nativeResult.type,
      hasCallbackUrl: nativeResult.type === 'success',
      error: nativeResult.type === 'error' ? nativeResult.error : undefined,
    })

    if (nativeResult.type === 'success') {
      finishNativeWorkOSAuthCallbackOwner(nativeResult.callbackUrl)
      const callbackResult = await handleWorkOSAuthCallbackUrl(nativeResult.callbackUrl, {
        focusFirstWindowOnSuccess: options.focusFirstWindowOnCallback,
      })
      authDebug('sign-in:callback-result', {
        success: callbackResult.success,
        error: callbackResult.success ? undefined : callbackResult.error,
        hasRetryExternalUrl: callbackResult.success ? false : Boolean(callbackResult.retryExternalUrl),
      })
      if (callbackResult.success) return { success: true, session: callbackResult.session }
      if (callbackResult.retryExternalUrl) return { success: true, pendingExternalBrowser: true }
      return { success: false, error: callbackResult.error }
    }

    finishNativeWorkOSAuthCallbackOwner()
    if (nativeResult.type === 'canceled') {
      return { success: false, error: 'Sign-in was canceled.' }
    }

    if (nativeResult.type === 'error') {
      return { success: false, error: nativeResult.error }
    }

    authDebug('sign-in:fallback-open-external:start')
    await shell.openExternal(url)
    authDebug('sign-in:fallback-open-external:complete')
    return { success: true, pendingExternalBrowser: true }
  } catch (error) {
    authDebug('sign-in:failed', describeActionError(error))
    return { success: false, error: errorMessage(error) }
  }
}

export async function passwordSignInToWorkOSAuth(
  request: BrowserShellWorkOSAuthPasswordRequest,
): Promise<BrowserShellWorkOSAuthPasswordResult> {
  authDebug('password-sign-in:ipc', {
    hasEmail: Boolean(request.email?.trim()),
    hasPassword: Boolean(request.password),
  })
  const result = await passwordSignIn(request)
  if (result.success) {
    await emitWorkOSAuthChanged()
  }
  return result
}

export async function passwordSignUpToWorkOSAuth(
  request: BrowserShellWorkOSAuthPasswordRequest,
): Promise<BrowserShellWorkOSAuthPasswordResult> {
  authDebug('password-sign-up:ipc', {
    hasEmail: Boolean(request.email?.trim()),
    hasPassword: Boolean(request.password),
  })
  const result = await passwordSignUp(request)
  if (result.success) {
    await emitWorkOSAuthChanged()
  }
  return result
}

export async function verifyWorkOSAuthEmail(
  request: BrowserShellWorkOSAuthVerifyEmailRequest,
): Promise<BrowserShellWorkOSAuthPasswordResult> {
  authDebug('verify-email:ipc', {
    hasPendingAuthenticationToken: Boolean(request.pendingAuthenticationToken?.trim()),
    hasCode: Boolean(request.code?.trim()),
  })
  const result = await verifyEmail(request)
  if (result.success) {
    await emitWorkOSAuthChanged()
  }
  return result
}

async function signOutWorkOSBrowserSession(sessionId: string): Promise<void> {
  const url = getLogoutUrl(sessionId)
  const parsedUrl = new URL(url)
  authDebug('sign-out:workos-logout:start', {
    logoutOrigin: parsedUrl.origin,
    logoutPath: parsedUrl.pathname,
  })

  try {
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(LOGOUT_HTTP_TIMEOUT_MS),
    })
    authDebug('sign-out:workos-logout:complete', {
      status: response.status,
      redirected: response.redirected,
    })
  } catch (error) {
    authDebug('sign-out:workos-logout:failed', describeActionError(error))
  }
}

export async function signOutOfWorkOSAuth(): Promise<BrowserShellWorkOSAuthActionResult> {
  try {
    if (AUTH_BYPASS_ENABLED) {
      await emitWorkOSAuthChanged()
      return { success: true }
    }
    const sessionId = await getSessionId()
    authDebug('sign-out:start', { hasSessionId: Boolean(sessionId) })
    if (sessionId) {
      await signOutWorkOSBrowserSession(sessionId)
    }
    await clearSession()
    await emitWorkOSAuthChanged()
    return { success: true }
  } catch (error) {
    return { success: false, error: errorMessage(error) }
  }
}

export async function handleWorkOSAuthCallbackUrl(
  rawUrl: string,
  options: WorkOSAuthCallbackOptions = {},
): Promise<WorkOSAuthCallbackResult> {
  authDebug('callback-url:handle', {
    isWorkOSCallback: rawUrl.startsWith(`${WORKOS_AUTH_PROTOCOL}://`),
  })
  const result = await handleCallbackUrl(rawUrl)
  if (result.success) {
    if (options.focusFirstWindowOnSuccess !== false) {
      focusFirstWindow()
    }
    await emitWorkOSAuthChanged()
  } else if (result.retryExternalUrl) {
    authDebug('callback-url:retry-external-browser:start', {
      ...authNavigationUrlSummary(result.retryExternalUrl),
    })
    await shell.openExternal(result.retryExternalUrl)
    authDebug('callback-url:retry-external-browser:opened')
  }
  return result
}

export function registerWorkOSAuthIpcHandlers(options: WorkOSAuthRuntime = {}): void {
  runtime = options
  const handlers: WorkOSAuthIpcHandlers = {
    getSession: getWorkOSAuthSession,
    signIn: signInToWorkOSAuth,
    passwordSignIn: passwordSignInToWorkOSAuth,
    passwordSignUp: passwordSignUpToWorkOSAuth,
    verifyEmail: verifyWorkOSAuthEmail,
    signOut: signOutOfWorkOSAuth,
  }
  registerWorkOSAuthIpcAdapters(handlers)
}
