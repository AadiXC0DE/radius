import type { BrowserShellBrowserSurface } from '@shared/browser-surfaces/contracts'

export const AUTH_SHOW_DIALOG_CHANNEL = 'browser-shell:auth:show-dialog'

export type BrowserShellAuthKind = 'http' | 'proxy'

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
