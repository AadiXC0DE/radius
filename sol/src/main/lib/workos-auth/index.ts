import { app, BrowserWindow, shell } from 'electron'
import { resolve } from 'node:path'

import {
  WORKOS_AUTH_CHANGED_EVENT,
  type BrowserShellWorkOSAuthActionResult,
  type BrowserShellWorkOSAuthScreenHint,
  type BrowserShellWorkOSAuthSession,
} from '@shared/workos-auth/contracts'

import {
  clearSession,
  getLogoutUrl,
  getSession,
  getSessionId,
  getSignInUrl,
  handleCallbackUrl,
  WORKOS_AUTH_PROTOCOL,
  type WorkOSAuthCallbackResult,
} from './auth'
import {
  registerWorkOSAuthIpcHandlers as registerWorkOSAuthIpcAdapters,
  type WorkOSAuthIpcHandlers,
} from './ipc-handlers'

export { isWorkOSAuthCallbackUrl, WORKOS_AUTH_PROTOCOL } from './auth'

type WorkOSAuthRuntime = {
  onChanged?: () => void
}

let runtime: WorkOSAuthRuntime = {}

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
  screenHint: BrowserShellWorkOSAuthScreenHint = 'sign-in',
): Promise<BrowserShellWorkOSAuthActionResult> {
  try {
    const url = await getSignInUrl(screenHint)
    await shell.openExternal(url)
    return { success: true }
  } catch (error) {
    return { success: false, error: errorMessage(error) }
  }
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
    signOut: signOutOfWorkOSAuth,
  }
  registerWorkOSAuthIpcAdapters(handlers)
}
