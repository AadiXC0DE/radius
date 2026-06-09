import { ipcMain } from 'electron'

import {
  WORKOS_AUTH_GET_SESSION_CHANNEL,
  WORKOS_AUTH_SIGN_IN_CHANNEL,
  WORKOS_AUTH_SIGN_OUT_CHANNEL,
  type BrowserShellWorkOSAuthActionResult,
  type BrowserShellWorkOSAuthScreenHint,
  type BrowserShellWorkOSAuthSession,
  type BrowserShellWorkOSAuthSignInRequest,
} from '@shared/workos-auth/contracts'

export type WorkOSAuthIpcHandlers = {
  getSession: () => Promise<BrowserShellWorkOSAuthSession>
  signIn: (screenHint?: BrowserShellWorkOSAuthScreenHint) => Promise<BrowserShellWorkOSAuthActionResult>
  signOut: () => Promise<BrowserShellWorkOSAuthActionResult>
}

let registered = false

export function registerWorkOSAuthIpcHandlers(handlers: WorkOSAuthIpcHandlers): void {
  if (registered) return
  registered = true

  ipcMain.handle(WORKOS_AUTH_GET_SESSION_CHANNEL, () => handlers.getSession())
  ipcMain.handle(
    WORKOS_AUTH_SIGN_IN_CHANNEL,
    (_event, request?: BrowserShellWorkOSAuthSignInRequest) => handlers.signIn(request?.screenHint),
  )
  ipcMain.handle(WORKOS_AUTH_SIGN_OUT_CHANNEL, () => handlers.signOut())
}
