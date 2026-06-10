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
  passwordSignIn,
  passwordSignUp,
  verifyEmail,
  WORKOS_AUTH_PROTOCOL,
  type WorkOSAuthCallbackResult,
} from './auth'
import {
  registerWorkOSAuthIpcHandlers as registerWorkOSAuthIpcAdapters,
  type WorkOSAuthIpcHandlers,
} from './ipc-handlers'
import { startMacAuthSession } from './native-auth-session'

export { isWorkOSAuthCallbackUrl, WORKOS_AUTH_PROTOCOL } from './auth'

type WorkOSAuthRuntime = {
  onChanged?: () => void
}

let runtime: WorkOSAuthRuntime = {}
const AUTH_DEBUG_ENABLED = process.env.SOL_WORKOS_AUTH_DEBUG === '1'
const AUTH_LOG_PREFIX = '[browser-shell:workos-auth]'

function authDebug(event: string, detail: Record<string, unknown> = {}): void {
  if (!AUTH_DEBUG_ENABLED) return
  console.info(AUTH_LOG_PREFIX, event, detail)
}

function isDefaultAppProcess(): boolean {
  return Boolean((process as NodeJS.Process & { defaultApp?: boolean }).defaultApp)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function focusFirstWindow(): void {
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  if (!window || window.isDestroyed()) return
  if (window.isMinimized()) window.restore()
  window.focus()
}

async function emitWorkOSAuthChanged(): Promise<void> {
  const session = await getSession()
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) continue
    window.webContents.send(WORKOS_AUTH_CHANGED_EVENT, session)
  }
  runtime.onChanged?.()
}

export function registerWorkOSAuthProtocol(): void {
  if (isDefaultAppProcess() && process.argv.length >= 2) {
    app.setAsDefaultProtocolClient(WORKOS_AUTH_PROTOCOL, process.execPath, [resolve(process.argv[1])])
    return
  }
  app.setAsDefaultProtocolClient(WORKOS_AUTH_PROTOCOL)
}

export async function getWorkOSAuthSession(): Promise<BrowserShellWorkOSAuthSession> {
  return getSession()
}

export async function signInToWorkOSAuth(
  request: BrowserShellWorkOSAuthSignInRequest = {},
): Promise<BrowserShellWorkOSAuthActionResult> {
  try {
    authDebug('sign-in:start', {
      provider: request.provider ?? 'authkit',
      hasLoginHint: Boolean(request.loginHint?.trim()),
      screenHint: request.screenHint,
    })
    const url = await getSignInUrl(request)
    authDebug('sign-in:url-ready', {
      authorizationOrigin: new URL(url).origin,
      authorizationPath: new URL(url).pathname,
    })
    const nativeResult = await startMacAuthSession(url, WORKOS_AUTH_PROTOCOL)
    authDebug('sign-in:native-result', {
      type: nativeResult.type,
      hasCallbackUrl: nativeResult.type === 'success',
      error: nativeResult.type === 'error' ? nativeResult.error : undefined,
    })

    if (nativeResult.type === 'success') {
      const callbackResult = await handleWorkOSAuthCallbackUrl(nativeResult.callbackUrl)
      authDebug('sign-in:callback-result', {
        success: callbackResult.success,
        error: callbackResult.success ? undefined : callbackResult.error,
      })
      return callbackResult.success
        ? { success: true, session: callbackResult.session }
        : { success: false, error: callbackResult.error }
    }

    if (nativeResult.type === 'canceled') {
      return { success: false, error: 'Sign-in was canceled.' }
    }

    if (nativeResult.type === 'error') {
      return { success: false, error: nativeResult.error }
    }

    await shell.openExternal(url)
    authDebug('sign-in:fallback-open-external')
    return { success: true }
  } catch (error) {
    authDebug('sign-in:failed', {
      error: error instanceof Error ? error.message : String(error),
    })
    return { success: false, error: errorMessage(error) }
  }
}

export async function passwordSignInToWorkOSAuth(
  request: BrowserShellWorkOSAuthPasswordRequest,
): Promise<BrowserShellWorkOSAuthPasswordResult> {
  const result = await passwordSignIn(request)
  if (result.success) {
    await emitWorkOSAuthChanged()
  }
  return result
}

export async function passwordSignUpToWorkOSAuth(
  request: BrowserShellWorkOSAuthPasswordRequest,
): Promise<BrowserShellWorkOSAuthPasswordResult> {
  const result = await passwordSignUp(request)
  if (result.success) {
    await emitWorkOSAuthChanged()
  }
  return result
}

export async function verifyWorkOSAuthEmail(
  request: BrowserShellWorkOSAuthVerifyEmailRequest,
): Promise<BrowserShellWorkOSAuthPasswordResult> {
  const result = await verifyEmail(request)
  if (result.success) {
    await emitWorkOSAuthChanged()
  }
  return result
}

export async function signOutOfWorkOSAuth(): Promise<BrowserShellWorkOSAuthActionResult> {
  try {
    const sessionId = getSessionId()
    if (sessionId) {
      await shell.openExternal(getLogoutUrl(sessionId))
    }
    clearSession()
    await emitWorkOSAuthChanged()
    return { success: true }
  } catch (error) {
    return { success: false, error: errorMessage(error) }
  }
}

export async function handleWorkOSAuthCallbackUrl(rawUrl: string): Promise<WorkOSAuthCallbackResult> {
  const result = await handleCallbackUrl(rawUrl)
  if (result.success) {
    focusFirstWindow()
    await emitWorkOSAuthChanged()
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
