import type { BrowserShellBrowserSurface } from '@shared/browser-surfaces/contracts'

// Only the TLS client certificate chooser is embedder-rendered. USB / HID /
// Serial / Bluetooth device requests inside a ContentView open Chromium's
// native device chooser dialog in the Electron fork and never reach Radius.
export const CHOOSERS_SHOW_DIALOG_CHANNEL = 'browser-shell:choosers:show-dialog'
export const CHOOSERS_HIDE_DIALOG_CHANNEL = 'browser-shell:choosers:hide-dialog'

export type BrowserShellChooserKind = 'client-certificate'

export interface BrowserShellChooserCertificate {
  certIndex: number
  subject: string
  issuer: string
  validNotBefore: string
  validNotAfter: string
  serialNumber: string
  fingerprintSha256: string
}

export interface BrowserShellChooserDialogRequest {
  promptId?: string
  kind: BrowserShellChooserKind
  origin: string
  browserSurface?: BrowserShellBrowserSurface
  certificates?: BrowserShellChooserCertificate[]
  host?: string
  port?: number
}

export type BrowserShellChooserDialogResponse =
  | { action: 'cancel' }
  | { action: 'select-certificate'; certIndex: number }
