import { shell } from 'electron'

import {
  exchangeCodeForTokens,
  generateOAuthState,
  getWorkOSAuthorizationUrl,
} from './workos-config'
import {
  getWorkOSCallbackServerLastError,
  isWorkOSCallbackServerRunning,
  onWorkOSCallback,
  startWorkOSCallbackServer,
} from './workos-callback-server'
import { storeWorkOSTokens } from './workos-token-storage'

// Orchestrates the WorkOS AuthKit login flow:
//   1. Generate a CSRF state token and remember it in-process.
//   2. Make sure the loopback callback server is listening.
//   3. Open the AuthKit authorize URL in the user's default browser.
//   4. Wait (with a long timeout) for the loopback server to deliver
//      the matching callback.
//   5. Exchange the code via the inspector backend's /api/auth/workos/
//      exchange endpoint and persist the resulting tokens.
//
// Mirrors `inspector/app/lib/conveyor/handlers/workos-auth-handler.ts`'s
// `handleWorkOSLogin` + `handleWorkOSCallback` collapsed into a single
// promise — browser-shell doesn't need the renderer-facing send-events
// the desktop app does because the settings snapshot rebuilds from
// token storage on every refresh.

const LOGIN_TIMEOUT_MS = 5 * 60 * 1000 // 5 minutes — typical OAuth UX budget

export interface LoginResult {
  ok: boolean
  /** Populated when `ok === false`; surfaces the failure cause to the UI. */
  reason?: 'timeout' | 'aborted' | 'state-mismatch' | 'exchange-failed' | 'callback-error'
  message?: string
  user?: {
    id: string
    email: string
    name?: string
  }
}

let inflightLogin: Promise<LoginResult> | null = null

/**
 * Start an interactive WorkOS login. If a login is already in progress
 * the same promise is returned so the UI doesn't end up with two
 * simultaneous authorize URLs.
 */
export function startWorkOSLogin(): Promise<LoginResult> {
  if (inflightLogin) return inflightLogin
  inflightLogin = runLogin().finally(() => {
    inflightLogin = null
  })
  return inflightLogin
}

async function runLogin(): Promise<LoginResult> {
  if (!isWorkOSCallbackServerRunning()) {
    startWorkOSCallbackServer()
  }
  // Give the server a short tick to bind before we open the browser.
  await new Promise<void>((resolve) => setTimeout(resolve, 100))
  if (!isWorkOSCallbackServerRunning()) {
    const bindError = getWorkOSCallbackServerLastError()
    let detail =
      'Local OAuth callback server failed to start on port 19848.'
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
  const url = getWorkOSAuthorizationUrl(state)

  const callbackPromise = new Promise<LoginResult>((resolve) => {
    let settled = false

    const settle = (result: LoginResult) => {
      if (settled) return
      settled = true
      unsubscribe()
      clearTimeout(timeoutHandle)
      resolve(result)
    }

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

  // Open the system browser. `shell.openExternal` returns once the OS
  // has handed off the URL — completion of the actual user flow is
  // signalled via the loopback callback above.
  try {
    await shell.openExternal(url)
  } catch (error) {
    return {
      ok: false,
      reason: 'callback-error',
      message: `Failed to open browser for WorkOS login: ${error instanceof Error ? error.message : String(error)}`,
    }
  }

  return callbackPromise
}
