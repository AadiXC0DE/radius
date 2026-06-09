import { BrowserWindow } from 'electron'

import type {
  BrowserShellAuthLoginRequest,
  BrowserShellAuthLoginResult,
} from '@shared/auth/contracts'
import { AUTH_WINDOW_DEFAULT_SIZE } from '@main/windows/browser-window-options'

import {
  exchangeCodeForTokens,
  generateOAuthState,
  getWorkOSAuthorizationUrl,
  LOOPBACK_AUTH_PORT,
  LOOPBACK_AUTH_PATH,
  SOL_AUTH_REDIRECT_URI,
  SOL_AUTH_SCHEME,
} from './workos-config'
import {
  getWorkOSCallbackServerLastError,
  isWorkOSCallbackServerRunning,
  onWorkOSCallback,
  startWorkOSCallbackServer,
} from './workos-callback-server'
import {
  isWebAuthSessionAvailable,
  startWebAuthSession,
} from './native-web-auth-bridge'
import { storeWorkOSTokens } from './workos-token-storage'

// Orchestrates the WorkOS AuthKit login flow.
//
// Preferred path (macOS): hand the AuthKit authorize URL to the system
// `ASWebAuthenticationSession` (see native-web-auth-bridge). The OS opens it in
// a managed browser session, captures the redirect to `sol://auth/callback`
// itself, and returns focus to Sol automatically — so there's no loopback HTTP
// server, no Chrome window puppeteering, and no Google "embedded user agent"
// rejection.
//
// Fallback path (web-auth addon unavailable, e.g. non-macOS): run a loopback
// callback server and load the authorize URL in a dedicated Sol auth window.
// This works for email/password and the hosted AuthKit UI; native Google SSO
// needs the system browser (the preferred path).
//
// Mirrors `inspector/app/lib/conveyor/handlers/workos-auth-handler.ts`'s
// `handleWorkOSLogin` + `handleWorkOSCallback` collapsed into a single promise.

const LOGIN_TIMEOUT_MS = 5 * 60 * 1000 // 5 minutes — typical OAuth UX budget
type WorkOSAuthWindowPresentation = 'modal' | 'standalone'

let inflightLogin: Promise<BrowserShellAuthLoginResult> | null = null

interface WorkOSLoginOptions {
  closeWindowOnSuccess?: boolean
  onCallbackReceived?: () => void
  onAuthWindowCreated?: (window: BrowserWindow) => void
  parentWindow?: BrowserWindow | null
  presentation?: WorkOSAuthWindowPresentation
}

/**
 * Start an interactive WorkOS login. If a login is already in progress
 * the same promise is returned so the UI doesn't end up with two
 * simultaneous authorize URLs.
 */
export function startWorkOSLogin(
  options: BrowserShellAuthLoginRequest = {},
  loginOptions: WorkOSLoginOptions = {},
): Promise<BrowserShellAuthLoginResult> {
  if (inflightLogin) return inflightLogin
  inflightLogin = runLogin(options, loginOptions).finally(() => {
    inflightLogin = null
  })
  return inflightLogin
}

function runLogin(
  options: BrowserShellAuthLoginRequest,
  loginOptions: WorkOSLoginOptions,
): Promise<BrowserShellAuthLoginResult> {
  if (isWebAuthSessionAvailable()) {
    return runLoginViaWebAuth(options, loginOptions)
  }
  return runLoginViaLoopbackPopup(options, loginOptions)
}

// --- Preferred path: ASWebAuthenticationSession ----------------------------

async function runLoginViaWebAuth(
  options: BrowserShellAuthLoginRequest,
  loginOptions: WorkOSLoginOptions,
): Promise<BrowserShellAuthLoginResult> {
  const state = generateOAuthState()
  const url = getWorkOSAuthorizationUrl(state, {
    loginHint: options.loginHint,
    provider: options.provider,
    screenHint: options.screenHint,
    redirectUri: SOL_AUTH_REDIRECT_URI,
  })

  let session: Awaited<ReturnType<typeof startWebAuthSession>>
  try {
    session = await startWebAuthSession(url, SOL_AUTH_SCHEME)
  } catch (error) {
    return {
      ok: false,
      reason: 'callback-error',
      message: `Failed to open WorkOS sign-in: ${error instanceof Error ? error.message : String(error)}`,
    }
  }

  if (!session.ok) {
    if (session.canceled) {
      return { ok: false, reason: 'aborted', message: 'Sign-in was canceled.' }
    }
    return {
      ok: false,
      reason: 'callback-error',
      message: session.error || 'Web authentication failed',
    }
  }

  let callback: URL
  try {
    callback = new URL(session.callbackUrl)
  } catch {
    return {
      ok: false,
      reason: 'callback-error',
      message: 'WorkOS callback URL was malformed',
    }
  }

  const errorParam = callback.searchParams.get('error')
  if (errorParam) {
    return {
      ok: false,
      reason: 'callback-error',
      message: callback.searchParams.get('error_description') || errorParam,
    }
  }

  const code = callback.searchParams.get('code')
  const returnedState = callback.searchParams.get('state')
  if (!code || !returnedState) {
    return {
      ok: false,
      reason: 'callback-error',
      message: 'WorkOS callback missing code or state',
    }
  }
  // CSRF check — the redirect must carry the state we just generated.
  if (returnedState !== state) {
    return {
      ok: false,
      reason: 'callback-error',
      message: 'WorkOS callback state did not match the request (possible CSRF)',
    }
  }

  loginOptions.onCallbackReceived?.()

  try {
    const tokens = await exchangeCodeForTokens(code)
    await storeWorkOSTokens({
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn: tokens.expiresIn,
      sessionId: tokens.sessionId,
      user: tokens.user,
    })
    return {
      ok: true,
      user: {
        id: tokens.user.id,
        email: tokens.user.email,
        name:
          [tokens.user.firstName, tokens.user.lastName].filter(Boolean).join(' ') ||
          undefined,
      },
    }
  } catch (error) {
    return {
      ok: false,
      reason: 'exchange-failed',
      message: error instanceof Error ? error.message : String(error),
    }
  }
}

// --- Fallback path: loopback server + Sol auth window ----------------------

async function runLoginViaLoopbackPopup(
  options: BrowserShellAuthLoginRequest,
  loginOptions: WorkOSLoginOptions,
): Promise<BrowserShellAuthLoginResult> {
  if (!isWorkOSCallbackServerRunning()) {
    startWorkOSCallbackServer()
  }
  // Give the server a short tick to bind before we open the browser.
  await new Promise<void>((resolve) => setTimeout(resolve, 100))
  if (!isWorkOSCallbackServerRunning()) {
    const bindError = getWorkOSCallbackServerLastError()
    let detail = 'Local OAuth callback server failed to start on port 19848.'
    if (bindError?.code === 'EADDRINUSE') {
      if (bindError.holders.length > 0) {
        const list = bindError.holders
          .map((h) => `  • ${h.command} (PID ${h.pid})`)
          .join('\n')
        detail =
          `Port 19848 is already in use by:\n${list}\n\n` +
          `This is usually the inspector desktop app's dev callback server, ` +
          `or a stale browser-shell process from a previous launch.\n\n` +
          `To free the port, run:\n  kill ${bindError.holders.map((h) => h.pid).join(' ')}\n` +
          `then click Connect again.`
      } else {
        detail =
          'Port 19848 is already in use by another process. ' +
          'Stop the inspector desktop app (or any other process bound to that port) and click Connect again.'
      }
    } else if (bindError) {
      detail = `Local OAuth callback server failed to start: ${bindError.message}`
    }
    return {
      ok: false,
      reason: 'callback-error',
      message: detail,
    }
  }

  const state = generateOAuthState()
  const url = getWorkOSAuthorizationUrl(state, {
    loginHint: options.loginHint,
    provider: options.provider,
    screenHint: options.screenHint,
  })
  const parentWindow =
    loginOptions.parentWindow && !loginOptions.parentWindow.isDestroyed()
      ? loginOptions.parentWindow
      : null
  let authWindow: BrowserWindow | null = null

  let settleLogin: (result: BrowserShellAuthLoginResult) => void = () => {}
  const callbackPromise = new Promise<BrowserShellAuthLoginResult>((resolve) => {
    let settled = false

    const settle = (result: BrowserShellAuthLoginResult) => {
      if (settled) return
      settled = true
      unsubscribe()
      clearTimeout(timeoutHandle)
      const shouldCloseAuthWindow =
        !result.ok || loginOptions.closeWindowOnSuccess !== false
      if (shouldCloseAuthWindow && authWindow && !authWindow.isDestroyed()) {
        authWindow.close()
      }
      resolve(result)
    }
    settleLogin = settle

    const unsubscribe = onWorkOSCallback((payload) => {
      if (!payload.success) {
        settle({
          ok: false,
          reason: 'callback-error',
          message: payload.error || 'WorkOS authorization failed',
        })
        return
      }
      if (!payload.code || !payload.state) {
        settle({
          ok: false,
          reason: 'callback-error',
          message: 'WorkOS callback missing code or state',
        })
        return
      }
      // CSRF check: a callback for a different state belongs to a
      // different login attempt (e.g. another app on the same loopback
      // port) — ignore it and keep waiting for ours.
      if (payload.state !== state) {
        return
      }

      loginOptions.onCallbackReceived?.()

      const code = payload.code
      void (async () => {
        try {
          const tokens = await exchangeCodeForTokens(code)
          await storeWorkOSTokens({
            accessToken: tokens.accessToken,
            refreshToken: tokens.refreshToken,
            expiresIn: tokens.expiresIn,
            sessionId: tokens.sessionId,
            user: tokens.user,
          })
          settle({
            ok: true,
            user: {
              id: tokens.user.id,
              email: tokens.user.email,
              name:
                [tokens.user.firstName, tokens.user.lastName].filter(Boolean).join(' ') ||
                undefined,
            },
          })
        } catch (error) {
          settle({
            ok: false,
            reason: 'exchange-failed',
            message: error instanceof Error ? error.message : String(error),
          })
        }
      })()
    })

    const timeoutHandle = setTimeout(() => {
      settle({
        ok: false,
        reason: 'timeout',
        message: 'Login timed out waiting for WorkOS callback',
      })
    }, LOGIN_TIMEOUT_MS)
  })

  try {
    authWindow = openWorkOSAuthWindow(
      url,
      {
        parentWindow,
        presentation: loginOptions.presentation ?? 'modal',
      },
      (reason) => {
        settleLogin({
          ok: false,
          reason: 'aborted',
          message: reason,
        })
      },
    )
    loginOptions.onAuthWindowCreated?.(authWindow)
  } catch (error) {
    settleLogin({
      ok: false,
      reason: 'callback-error',
      message: `Failed to open WorkOS sign-in popup: ${error instanceof Error ? error.message : String(error)}`,
    })
  }

  return callbackPromise
}

function isAllowedAuthPopupUrl(value: string): boolean {
  try {
    const url = new URL(value)
    if (
      (url.hostname === '127.0.0.1' || url.hostname === 'localhost') &&
      url.port === String(LOOPBACK_AUTH_PORT) &&
      url.pathname === LOOPBACK_AUTH_PATH
    ) {
      return true
    }
    return url.protocol === 'https:'
  } catch {
    return false
  }
}

function openWorkOSAuthWindow(
  url: string,
  options: {
    parentWindow: BrowserWindow | null
    presentation: WorkOSAuthWindowPresentation
  },
  onAborted: (message: string) => void,
): BrowserWindow {
  const parentWindow =
    options.parentWindow && !options.parentWindow.isDestroyed()
      ? options.parentWindow
      : null
  const isModal = options.presentation === 'modal' && parentWindow !== null
  const popup = new BrowserWindow({
    width: AUTH_WINDOW_DEFAULT_SIZE.width,
    height: AUTH_WINDOW_DEFAULT_SIZE.height,
    minWidth: AUTH_WINDOW_DEFAULT_SIZE.minWidth,
    minHeight: AUTH_WINDOW_DEFAULT_SIZE.minHeight,
    ...(isModal ? { parent: parentWindow, modal: true } : {}),
    show: true,
    title: 'Sign in to Sol',
    autoHideMenuBar: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    backgroundColor: '#FCFCFB',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 13 },
    webPreferences: {
      ...(parentWindow ? { session: parentWindow.webContents.session } : {}),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
    },
  })

  let parentClosed = false
  const closeFromParent = () => {
    parentClosed = true
    if (!popup.isDestroyed()) popup.close()
  }

  const cleanup = () => {
    parentWindow?.off('closed', closeFromParent)
  }

  popup.setMenuBarVisibility(false)
  popup.webContents.setWindowOpenHandler((details) => {
    if (isAllowedAuthPopupUrl(details.url)) {
      void popup.loadURL(details.url)
    }
    return { action: 'deny' }
  })
  popup.webContents.on('will-navigate', (event, nextUrl) => {
    if (isAllowedAuthPopupUrl(nextUrl)) return
    event.preventDefault()
  })
  popup.webContents.on('will-redirect', (event, nextUrl) => {
    if (isAllowedAuthPopupUrl(nextUrl)) return
    event.preventDefault()
  })
  popup.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    if (validatedURL === 'about:blank') return
    if (errorCode === -3) return // Navigation was aborted by a newer redirect.
    console.warn('[browser-shell:workos-login] sign-in popup navigation failed', {
      errorCode,
      errorDescription,
      validatedURL,
    })
  })
  popup.once('closed', () => {
    cleanup()
    onAborted(parentClosed ? 'Sign-in window closed.' : 'Sign-in was canceled.')
  })
  parentWindow?.once('closed', closeFromParent)

  void popup.loadURL(url).catch((error) => {
    console.warn(
      '[browser-shell:workos-login] failed to load WorkOS sign-in popup',
      error instanceof Error ? error.message : String(error),
    )
  })

  return popup
}
